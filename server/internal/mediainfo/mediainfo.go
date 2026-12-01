// Package mediainfo reads what the upload rules need from a media file's
// headers: its type, its size in pixels, a video's duration, and the capture
// time its metadata records. Nothing is decoded: a file whose headers parse
// but whose content is broken passes here and fails later in the worker.
package mediainfo

import (
	"bytes"
	"errors"
	"io"
	"time"
)

// Type is a supported file type, recognised by its first bytes.
type Type struct {
	Kind        string // image or video
	ContentType string
	Ext         string
}

var (
	PNG  = Type{"image", "image/png", "png"}
	JPEG = Type{"image", "image/jpeg", "jpg"}
	WebP = Type{"image", "image/webp", "webp"}
	MP4  = Type{"video", "video/mp4", "mp4"}
	MOV  = Type{"video", "video/quicktime", "mov"}
)

// SniffLen is how many leading bytes Sniff needs.
const SniffLen = 12

// Sniff returns the type of a file that starts with head, or false.
func Sniff(head []byte) (Type, bool) {
	switch {
	case bytes.HasPrefix(head, []byte("\x89PNG\r\n\x1a\n")):
		return PNG, true
	case bytes.HasPrefix(head, []byte("\xff\xd8\xff")):
		return JPEG, true
	case len(head) >= 12 && string(head[:4]) == "RIFF" && string(head[8:12]) == "WEBP":
		return WebP, true
	case len(head) >= 12 && string(head[4:8]) == "ftyp":
		switch brand := string(head[8:12]); {
		case brand == "qt  ":
			return MOV, true
		case videoBrands[brand]:
			return MP4, true
		}
	}
	return Type{}, false
}

// videoBrands are the major brands of ISO base media files taken as MP4
// video. Others (HEIF images, audio-only M4A, …) aren't supported.
var videoBrands = map[string]bool{
	"isom": true, "iso2": true, "iso4": true, "iso5": true, "iso6": true,
	"mp41": true, "mp42": true, "avc1": true, "M4V ": true, "M4VP": true,
	"mmp4": true, "MSNV": true, "3gp4": true, "3gp5": true, "3gp6": true,
}

// Info is what the headers tell.
type Info struct {
	Width, Height int
	// Duration of a video.
	Duration time.Duration
	// CapturedAt is the capture time the metadata records, or zero.
	CapturedAt time.Time
}

// LongerSide is the larger of width and height, so that rotation doesn't
// matter.
func (i Info) LongerSide() int { return max(i.Width, i.Height) }

var (
	// ErrUnreadable means the headers can't be parsed.
	ErrUnreadable = errors.New("the file's headers can't be read")
	// ErrNoVideo means an MP4 or MOV file has no video track.
	ErrNoVideo = errors.New("the file has no video track")
)

// Read reads the headers of the file r of the given size and type (from
// Sniff).
func Read(r io.ReaderAt, size int64, t Type) (Info, error) {
	var info Info
	var err error
	switch t {
	case PNG:
		info, err = readPNG(r, size)
	case JPEG:
		info, err = readJPEG(r, size)
	case WebP:
		info, err = readWebP(r, size)
	case MP4, MOV:
		info, err = readMovie(r, size)
	default:
		return Info{}, errors.New("mediainfo: unknown type")
	}
	if errors.Is(err, ErrNoVideo) {
		return Info{}, err
	}
	if err != nil {
		return Info{}, errors.Join(ErrUnreadable, err)
	}
	if info.Width <= 0 || info.Height <= 0 {
		return Info{}, errors.Join(ErrUnreadable, errors.New("no size"))
	}
	return info, nil
}
