// Package media keeps uploaded files in a folder.
//
// A file is first written to a temporary file in the folder's .tmp
// subfolder, then renamed into place at <alliance id>/<observation id>.<ext>.
// Paths are built only from ids, numbers and the extension, never from the
// uploaded file name. The folder may hold files without an observation
// (from interrupted uploads), never observations without their file: a file
// is renamed into place before its observation is committed. CleanUp
// removes the leftovers.
//
// The workers put pictures of a recording's frames next to it, at
// <alliance id>/<observation id>_<frame_ms>ms.jpg, by way of .tmp too. Any of
// them can be missing. DeletePictures and DeleteAlliance remove them, and
// CleanUp those whose observation doesn't exist.
//
// A file that is sent in chunks has them at <alliance id>/<upload id>/<number>.part
// until the upload is completed.
package media

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// Store is a media folder.
type Store struct {
	dir string

	// inUse holds the temporary files being written, the files put in place
	// whose observations aren't committed yet, chunks that are just being put
	// in place, and the folders of chunks that are being put together (by full
	// path); CleanUp leaves them alone however old they are.
	mu    sync.Mutex
	inUse map[string]bool
}

// The workers depend on these for their pictures (pictures.py).
const (
	tmpDir   = ".tmp"
	tmpExt   = ".part"
	dirPerm  = 0o750 // the workers run as the same user
	filePerm = 0o640
)

// New returns the store in dir, creating dir and its temporary folder if
// needed.
func New(dir string) (*Store, error) {
	if err := os.MkdirAll(filepath.Join(dir, tmpDir), dirPerm); err != nil {
		return nil, fmt.Errorf("media folder: %w", err)
	}
	return &Store{dir: dir, inUse: map[string]bool{}}, nil
}

func (s *Store) use(full string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.inUse[full] = true
}

func (s *Store) release(full string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.inUse, full)
}

func (s *Store) used(full string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.inUse[full]
}

// TempFile is a file being written, not yet in place.
type TempFile struct {
	*os.File
	store *Store
}

// CreateTemp creates a temporary file in the store. Call Remove when it
// isn't put in place.
func (s *Store) CreateTemp() (*TempFile, error) {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	name := filepath.Join(s.dir, tmpDir, hex.EncodeToString(b)+tmpExt)
	s.use(name)
	f, err := os.OpenFile(name, os.O_RDWR|os.O_CREATE|os.O_EXCL, filePerm)
	if err != nil {
		s.release(name)
		return nil, fmt.Errorf("creating a temporary media file: %w", err)
	}
	return &TempFile{File: f, store: s}, nil
}

// Remove closes and deletes the temporary file.
func (t *TempFile) Remove() {
	_ = t.Close()
	_ = os.Remove(t.Name())
	t.store.release(t.Name())
}

var (
	idPattern          = regexp.MustCompile(`^[0-9A-HJKMNP-TV-Z]{26}$`)
	extPattern         = regexp.MustCompile(`^[a-z0-9]{1,5}$`)
	fileNamePattern    = regexp.MustCompile(`^([0-9A-HJKMNP-TV-Z]{26})\.[a-z0-9]{1,5}$`)
	pictureNamePattern = regexp.MustCompile(`^([0-9A-HJKMNP-TV-Z]{26})_[0-9]+ms\.jpg$`)
)

// Path is where the file of an observation lives, relative to the folder,
// with forward slashes.
func Path(allianceID, observationID, ext string) (string, error) {
	if !idPattern.MatchString(allianceID) || !idPattern.MatchString(observationID) || !extPattern.MatchString(ext) {
		return "", errors.New("media path: invalid id or extension")
	}
	return allianceID + "/" + observationID + "." + ext, nil
}

// PicturePath is where the picture of a recording's frame lives, relative to
// the folder, with forward slashes. The worker builds the same name
// (pictures.py), and pictureNamePattern recognises it.
func PicturePath(allianceID, observationID string, frameMs int) (string, error) {
	if !idPattern.MatchString(allianceID) || !idPattern.MatchString(observationID) {
		return "", errors.New("picture path: invalid id")
	}
	return fmt.Sprintf("%s/%s_%dms.jpg", allianceID, observationID, frameMs), nil
}

func (s *Store) full(path string) string {
	return filepath.Join(s.dir, filepath.FromSlash(path))
}

// Put closes the temporary file and renames it to path (from Path or
// ChunkPath), in place of a file that is already there. The new file
// counts as in use, safe from CleanUp, until Release or Delete.
func (s *Store) Put(t *TempFile, path string) error {
	if err := t.Sync(); err != nil {
		t.Remove()
		return err
	}
	if err := t.Close(); err != nil {
		t.Remove()
		return err
	}
	full := s.full(path)
	if err := os.MkdirAll(filepath.Dir(full), dirPerm); err != nil {
		t.Remove()
		return err
	}
	s.use(full)
	if err := os.Rename(t.Name(), full); err != nil {
		s.release(full)
		t.Remove()
		return fmt.Errorf("putting media file in place: %w", err)
	}
	s.release(t.Name())
	return nil
}

// Release ends the protection of a file put in place, once its observation
// is committed. A chunk needs none: its unfinished upload protects it.
func (s *Store) Release(path string) {
	s.release(s.full(path))
}

// ChunkPath is where a chunk of an unfinished chunked upload lives, relative
// to the folder, with forward slashes.
func ChunkPath(allianceID, uploadID string, number int) (string, error) {
	if !idPattern.MatchString(allianceID) || !idPattern.MatchString(uploadID) || number < 1 {
		return "", errors.New("chunk path: invalid id or number")
	}
	return fmt.Sprintf("%s/%s/%d%s", allianceID, uploadID, number, tmpExt), nil
}

// KeepChunks protects the chunks of an upload from CleanUp until release is
// called, also when the upload expires meanwhile. Call it before looking the
// upload up.
func (s *Store) KeepChunks(allianceID, uploadID string) (release func()) {
	folder := filepath.Join(s.dir, allianceID, uploadID)
	s.use(folder)
	return func() { s.release(folder) }
}

// OpenChunks reads the chunks of an unfinished upload, from 1 to count, as
// one file.
func (s *Store) OpenChunks(allianceID, uploadID string, count int) io.ReadCloser {
	return &chunkReader{store: s, allianceID: allianceID, uploadID: uploadID, count: count}
}

// chunkReader has only one chunk open at a time.
type chunkReader struct {
	store                *Store
	allianceID, uploadID string
	count                int
	opened               int // how many chunks were opened so far
	file                 *os.File
}

func (r *chunkReader) Read(p []byte) (int, error) {
	for {
		if r.file == nil {
			if r.opened == r.count {
				return 0, io.EOF
			}
			path, err := ChunkPath(r.allianceID, r.uploadID, r.opened+1)
			if err != nil {
				return 0, err
			}
			if r.file, err = r.store.Open(path); err != nil {
				return 0, err
			}
			r.opened++
		}
		n, err := r.file.Read(p)
		if !errors.Is(err, io.EOF) {
			return n, err
		}
		_ = r.Close()
		if n > 0 {
			return n, nil
		}
	}
}

func (r *chunkReader) Close() error {
	if r.file == nil {
		return nil
	}
	err := r.file.Close()
	r.file = nil
	return err
}

// DeleteChunks removes all chunks of an upload. None isn't an error.
func (s *Store) DeleteChunks(allianceID, uploadID string) error {
	if !idPattern.MatchString(allianceID) || !idPattern.MatchString(uploadID) {
		return errors.New("media: invalid id of a chunked upload")
	}
	return os.RemoveAll(filepath.Join(s.dir, allianceID, uploadID))
}

// Open opens the file at path (from Path, PicturePath or ChunkPath) for
// reading. A missing file is an error that matches os.ErrNotExist.
func (s *Store) Open(path string) (*os.File, error) {
	return os.Open(s.full(path))
}

// Delete removes the file at path (from Path). A missing file isn't an error.
func (s *Store) Delete(path string) error {
	full := s.full(path)
	defer s.release(full)
	err := os.Remove(full)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

// DeletePictures removes all pictures of an observation's frames, as far as
// possible: the error tells of those that are left. None isn't an error.
func (s *Store) DeletePictures(allianceID, observationID string) error {
	if !idPattern.MatchString(allianceID) || !idPattern.MatchString(observationID) {
		return errors.New("media: invalid id of an observation with pictures")
	}
	folder := filepath.Join(s.dir, allianceID)
	files, err := os.ReadDir(folder)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("listing media files: %w", err)
	}
	var errs []error
	for _, f := range files {
		if m := pictureNamePattern.FindStringSubmatch(f.Name()); m == nil || m[1] != observationID {
			continue
		}
		if err := os.Remove(filepath.Join(folder, f.Name())); err != nil && !errors.Is(err, os.ErrNotExist) {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

// DeleteAlliance removes the alliance's folder with all its files. A
// missing folder isn't an error.
func (s *Store) DeleteAlliance(allianceID string) error {
	if !idPattern.MatchString(allianceID) {
		return errors.New("media: invalid alliance id")
	}
	if err := os.RemoveAll(filepath.Join(s.dir, allianceID)); err != nil {
		return fmt.Errorf("removing the media folder of alliance %s: %w", allianceID, err)
	}
	return nil
}

// ExistingFunc returns which of the ids exist.
type ExistingFunc func(ctx context.Context, ids []string) (map[string]bool, error)

// CleanUp removes the files that no upload is still writing or committing:
// temporary files, and files in place and pictures whose observation doesn't
// exist, all only when they were last modified before cutoff, and chunks whose
// upload isn't unfinished any more. Those need no cutoff: an upload is known
// before its first chunk is, and one that has ended never goes on. Other files
// in the folder aren't the store's and are left alone. It returns how many
// files it removed.
func (s *Store) CleanUp(ctx context.Context, cutoff time.Time, observations, unfinished ExistingFunc) (int, error) {
	stale := func(full string, e os.DirEntry) bool {
		if e.IsDir() || s.used(full) {
			return false
		}
		info, err := e.Info()
		return err == nil && info.ModTime().Before(cutoff)
	}

	var remove []string
	temps, err := os.ReadDir(filepath.Join(s.dir, tmpDir))
	if err != nil {
		return 0, fmt.Errorf("listing temporary media files: %w", err)
	}
	for _, e := range temps {
		full := filepath.Join(s.dir, tmpDir, e.Name())
		if strings.HasSuffix(e.Name(), tmpExt) && stale(full, e) {
			remove = append(remove, full)
		}
	}

	// The full paths of the candidates, by the id of their observation or
	// chunked upload.
	media, chunks := map[string][]string{}, map[string][]string{}
	dirs, err := os.ReadDir(s.dir)
	if err != nil {
		return 0, fmt.Errorf("listing the media folder: %w", err)
	}
	for _, d := range dirs {
		if !d.IsDir() || !idPattern.MatchString(d.Name()) {
			continue
		}
		files, err := os.ReadDir(filepath.Join(s.dir, d.Name()))
		if err != nil {
			return 0, fmt.Errorf("listing media files: %w", err)
		}
		for _, f := range files {
			full := filepath.Join(s.dir, d.Name(), f.Name())
			for _, pattern := range []*regexp.Regexp{fileNamePattern, pictureNamePattern} {
				if m := pattern.FindStringSubmatch(f.Name()); m != nil && stale(full, f) {
					media[m[1]] = append(media[m[1]], full)
				}
			}
			if !f.IsDir() || !idPattern.MatchString(f.Name()) || s.used(full) {
				continue
			}
			parts, err := os.ReadDir(full)
			if errors.Is(err, os.ErrNotExist) {
				continue // the upload ended just now
			}
			if err != nil {
				return 0, fmt.Errorf("listing chunks: %w", err)
			}
			for _, part := range parts {
				chunk := filepath.Join(full, part.Name())
				if strings.HasSuffix(part.Name(), tmpExt) && !part.IsDir() && !s.used(chunk) {
					chunks[f.Name()] = append(chunks[f.Name()], chunk)
				}
			}
		}
	}
	for _, c := range []struct {
		files  map[string][]string
		exists ExistingFunc
	}{{media, observations}, {chunks, unfinished}} {
		for ids := range slices.Chunk(slices.Collect(maps.Keys(c.files)), 1000) {
			found, err := c.exists(ctx, ids)
			if err != nil {
				return 0, err
			}
			for _, id := range ids {
				if !found[id] {
					remove = append(remove, c.files[id]...)
				}
			}
		}
	}

	removed := 0
	var errs []error
	for _, full := range remove {
		if err := os.Remove(full); err != nil && !errors.Is(err, os.ErrNotExist) {
			errs = append(errs, err)
			continue
		}
		removed++
	}
	for _, files := range chunks {
		_ = os.Remove(filepath.Dir(files[0])) // fails unless it is empty now
	}
	return removed, errors.Join(errs...)
}
