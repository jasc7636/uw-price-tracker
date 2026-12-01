// Package media keeps uploaded files in a folder.
//
// A file is first written to a temporary file in the folder's .tmp
// subfolder, then renamed into place at <alliance id>/<observation id>.<ext>.
// Paths are built only from those ids and the extension, never from the
// uploaded file name. The folder may hold files without an observation
// (from interrupted uploads), never observations without their file: a file
// is renamed into place before its observation is committed.
package media

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
)

// Store is a media folder.
type Store struct {
	dir string
}

const (
	tmpDir   = ".tmp"
	dirPerm  = 0o750 // the workers read the folder with the server's group
	filePerm = 0o640
)

// New returns the store in dir, creating dir and its temporary folder if
// needed.
func New(dir string) (*Store, error) {
	if err := os.MkdirAll(filepath.Join(dir, tmpDir), dirPerm); err != nil {
		return nil, fmt.Errorf("media folder: %w", err)
	}
	return &Store{dir: dir}, nil
}

// TempFile is a file being written, not yet in place.
type TempFile struct {
	*os.File
}

// CreateTemp creates a temporary file in the store. Call Remove when it
// isn't put in place.
func (s *Store) CreateTemp() (*TempFile, error) {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	f, err := os.OpenFile(filepath.Join(s.dir, tmpDir, hex.EncodeToString(b)+".part"),
		os.O_RDWR|os.O_CREATE|os.O_EXCL, filePerm)
	if err != nil {
		return nil, fmt.Errorf("creating a temporary media file: %w", err)
	}
	return &TempFile{f}, nil
}

// Remove closes and deletes the temporary file.
func (t *TempFile) Remove() {
	_ = t.Close()
	_ = os.Remove(t.Name())
}

var (
	idPattern  = regexp.MustCompile(`^[0-9A-HJKMNP-TV-Z]{26}$`)
	extPattern = regexp.MustCompile(`^[a-z0-9]{1,5}$`)
)

// Path is where the file of an observation lives, relative to the folder,
// with forward slashes.
func Path(allianceID, observationID, ext string) (string, error) {
	if !idPattern.MatchString(allianceID) || !idPattern.MatchString(observationID) || !extPattern.MatchString(ext) {
		return "", errors.New("media path: invalid id or extension")
	}
	return allianceID + "/" + observationID + "." + ext, nil
}

// Put closes the temporary file and renames it to path (from Path).
func (s *Store) Put(t *TempFile, path string) error {
	if err := t.Sync(); err != nil {
		t.Remove()
		return err
	}
	if err := t.Close(); err != nil {
		_ = os.Remove(t.Name())
		return err
	}
	full := filepath.Join(s.dir, filepath.FromSlash(path))
	if err := os.MkdirAll(filepath.Dir(full), dirPerm); err != nil {
		_ = os.Remove(t.Name())
		return err
	}
	if err := os.Rename(t.Name(), full); err != nil {
		_ = os.Remove(t.Name())
		return fmt.Errorf("putting media file in place: %w", err)
	}
	return nil
}

// Delete removes the file at path (from Path). A missing file isn't an error.
func (s *Store) Delete(path string) error {
	err := os.Remove(filepath.Join(s.dir, filepath.FromSlash(path)))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}
