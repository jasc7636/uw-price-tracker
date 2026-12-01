// Package media keeps uploaded files in a folder.
//
// A file is first written to a temporary file in the folder's .tmp
// subfolder, then renamed into place at <alliance id>/<observation id>.<ext>.
// Paths are built only from those ids and the extension, never from the
// uploaded file name. The folder may hold files without an observation
// (from interrupted uploads), never observations without their file: a file
// is renamed into place before its observation is committed. CleanUp
// removes the leftovers.
package media

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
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

	// inUse holds the temporary files being written and the files put in
	// place whose observations aren't committed yet (by full path); CleanUp
	// leaves them alone however old they are.
	mu    sync.Mutex
	inUse map[string]bool
}

const (
	tmpDir   = ".tmp"
	tmpExt   = ".part"
	dirPerm  = 0o750 // the workers read the folder with the server's group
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
	idPattern       = regexp.MustCompile(`^[0-9A-HJKMNP-TV-Z]{26}$`)
	extPattern      = regexp.MustCompile(`^[a-z0-9]{1,5}$`)
	fileNamePattern = regexp.MustCompile(`^([0-9A-HJKMNP-TV-Z]{26})\.[a-z0-9]{1,5}$`)
)

// Path is where the file of an observation lives, relative to the folder,
// with forward slashes.
func Path(allianceID, observationID, ext string) (string, error) {
	if !idPattern.MatchString(allianceID) || !idPattern.MatchString(observationID) || !extPattern.MatchString(ext) {
		return "", errors.New("media path: invalid id or extension")
	}
	return allianceID + "/" + observationID + "." + ext, nil
}

func (s *Store) full(path string) string {
	return filepath.Join(s.dir, filepath.FromSlash(path))
}

// Put closes the temporary file and renames it to path (from Path). The file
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
// is committed.
func (s *Store) Release(path string) {
	s.release(s.full(path))
}

// Open opens the file at path (from Path) for reading. A missing file is
// an error that matches os.ErrNotExist.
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

// ObservationsFunc returns which of the observation ids exist.
type ObservationsFunc func(ctx context.Context, ids []string) (map[string]bool, error)

// CleanUp removes the files last modified before cutoff that no upload is
// still writing or committing: temporary files, and files in place whose
// observation doesn't exist (as exists tells). Other files in the folder
// aren't the store's and are left alone. It returns how many files it
// removed.
func (s *Store) CleanUp(ctx context.Context, cutoff time.Time, exists ObservationsFunc) (int, error) {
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

	byID := map[string]string{} // observation id → full path of a candidate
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
			m := fileNamePattern.FindStringSubmatch(f.Name())
			full := filepath.Join(s.dir, d.Name(), f.Name())
			if m != nil && stale(full, f) {
				byID[m[1]] = full
			}
		}
	}
	ids := make([]string, 0, len(byID))
	for id := range byID {
		ids = append(ids, id)
	}
	for batch := range slices.Chunk(ids, 1000) {
		found, err := exists(ctx, batch)
		if err != nil {
			return 0, err
		}
		for _, id := range batch {
			if !found[id] {
				remove = append(remove, byID[id])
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
	return removed, errors.Join(errs...)
}
