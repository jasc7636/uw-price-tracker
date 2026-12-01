package mediainfo

import (
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"time"
)

// maxMoovBytes bounds the movie header read into memory. Its sample tables
// grow with the length; a few minutes of video need well under 1 MB.
const maxMoovBytes = 8 << 20

// readMovie reads an MP4 or MOV file's movie header (moov), wherever it is
// in the file: the duration from mvhd, the size from the first video
// track's tkhd.
func readMovie(r io.ReaderAt, size int64) (Info, error) {
	start, length, err := findTopLevelBox(r, size, "moov")
	if err != nil {
		return Info{}, err
	}
	if length > maxMoovBytes {
		return Info{}, fmt.Errorf("movie header of %d bytes", length)
	}
	moov := make([]byte, length)
	if _, err := r.ReadAt(moov, start); err != nil {
		return Info{}, err
	}

	var info Info
	var haveHeader, haveVideo bool
	err = eachBox(moov, func(typ string, b []byte) error {
		switch typ {
		case "mvhd":
			haveHeader = true
			return readMovieHeader(b, &info)
		case "trak":
			if haveVideo {
				return nil
			}
			w, h, video, err := readTrack(b)
			if video {
				haveVideo = true
				info.Width, info.Height = w, h
			}
			return err
		}
		return nil
	})
	switch {
	case err != nil:
		return Info{}, err
	case !haveHeader:
		return Info{}, errors.New("no movie header box")
	case !haveVideo:
		return Info{}, ErrNoVideo
	}
	return info, nil
}

// findTopLevelBox returns the payload offset and length of the first box of
// type typ at the top level of the file.
func findTopLevelBox(r io.ReaderAt, size int64, typ string) (int64, int64, error) {
	be := binary.BigEndian
	hdr := make([]byte, 16)
	for pos := int64(0); pos+8 <= size; {
		if _, err := r.ReadAt(hdr[:8], pos); err != nil {
			return 0, 0, err
		}
		boxSize, hdrLen := int64(be.Uint32(hdr)), int64(8)
		switch boxSize {
		case 0: // to the end of the file
			boxSize = size - pos
		case 1: // 64-bit size follows the type
			if _, err := r.ReadAt(hdr[8:16], pos+8); err != nil {
				return 0, 0, err
			}
			large := be.Uint64(hdr[8:])
			if large > math.MaxInt64 {
				return 0, 0, errors.New("box size out of range")
			}
			boxSize, hdrLen = int64(large), 16
		}
		if boxSize < hdrLen || boxSize > size-pos {
			return 0, 0, fmt.Errorf("box %q of %d bytes doesn't fit the file", hdr[4:8], boxSize)
		}
		if string(hdr[4:8]) == typ {
			return pos + hdrLen, boxSize - hdrLen, nil
		}
		pos += boxSize
	}
	return 0, 0, fmt.Errorf("no %s box", typ)
}

// eachBox calls fn with the type and payload of each box in b.
func eachBox(b []byte, fn func(typ string, payload []byte) error) error {
	be := binary.BigEndian
	for len(b) > 0 {
		if len(b) < 8 {
			return errors.New("truncated box header")
		}
		boxSize, hdrLen := uint64(be.Uint32(b)), uint64(8)
		switch boxSize {
		case 0:
			boxSize = uint64(len(b))
		case 1:
			if len(b) < 16 {
				return errors.New("truncated box header")
			}
			boxSize, hdrLen = be.Uint64(b[8:]), 16
		}
		if boxSize < hdrLen || boxSize > uint64(len(b)) {
			return fmt.Errorf("box %q doesn't fit its parent", b[4:8])
		}
		if err := fn(string(b[4:8]), b[hdrLen:boxSize]); err != nil {
			return err
		}
		b = b[boxSize:]
	}
	return nil
}

// macEpoch is where MP4 and MOV times count from.
var macEpoch = time.Date(1904, 1, 1, 0, 0, 0, 0, time.UTC)

// readMovieHeader reads the duration and creation time of mvhd.
func readMovieHeader(b []byte, info *Info) error {
	be := binary.BigEndian
	var created, timescale, duration uint64
	switch {
	case len(b) >= 20 && b[0] == 0:
		created, timescale, duration = uint64(be.Uint32(b[4:])), uint64(be.Uint32(b[12:])), uint64(be.Uint32(b[16:]))
		if duration == math.MaxUint32 {
			duration = 0
		}
	case len(b) >= 32 && b[0] == 1:
		created, timescale, duration = be.Uint64(b[4:]), uint64(be.Uint32(b[20:])), be.Uint64(b[24:])
		if duration == math.MaxUint64 {
			duration = 0
		}
	default:
		return errors.New("unknown movie header")
	}
	if timescale == 0 || duration == 0 {
		return errors.New("the movie header has no duration")
	}
	secs := duration / timescale
	if secs > 1<<32 {
		return errors.New("duration out of range")
	}
	info.Duration = time.Duration(secs)*time.Second +
		time.Duration((duration%timescale)*uint64(time.Second)/timescale)
	if created > 0 && created < 1<<40 { // later is garbage
		info.CapturedAt = time.Unix(macEpoch.Unix()+int64(created), 0).UTC()
	}
	return nil
}

// readTrack reads a trak box: its presentation size from tkhd, and whether
// it is a video track from mdia/hdlr.
func readTrack(b []byte) (w, h int, video bool, err error) {
	be := binary.BigEndian
	err = eachBox(b, func(typ string, p []byte) error {
		switch typ {
		case "tkhd":
			at := 76 // version 0
			if len(p) > 0 && p[0] == 1 {
				at = 88
			}
			if len(p) < at+8 {
				return errors.New("truncated track header")
			}
			// 16.16 fixed point
			w, h = int(be.Uint32(p[at:])>>16), int(be.Uint32(p[at+4:])>>16)
		case "mdia":
			return eachBox(p, func(typ string, p []byte) error {
				if typ == "hdlr" {
					if len(p) < 12 {
						return errors.New("truncated handler box")
					}
					video = string(p[8:12]) == "vide"
				}
				return nil
			})
		}
		return nil
	})
	return w, h, video, err
}
