package mediainfo

import (
	"bytes"
	"encoding/binary"
	"errors"
	"io"
	"time"

	"golang.org/x/image/webp"
)

// readPNG reads the IHDR chunk, which must come first, and an eXIf chunk if
// there is one.
func readPNG(r io.ReaderAt, size int64) (Info, error) {
	be := binary.BigEndian
	b := make([]byte, 24)
	if _, err := r.ReadAt(b, 0); err != nil {
		return Info{}, err
	}
	if string(b[12:16]) != "IHDR" {
		return Info{}, errors.New("PNG without IHDR")
	}
	w, h := be.Uint32(b[16:]), be.Uint32(b[20:])
	if w > 1<<31-1 || h > 1<<31-1 {
		return Info{}, errors.New("PNG size out of range")
	}
	info := Info{Width: int(w), Height: int(h)}

	// eXIf belongs before the image data, but some writers put it after.
	hdr := make([]byte, 8)
	for pos := int64(8); pos+8 <= size; {
		if _, err := r.ReadAt(hdr, pos); err != nil {
			break
		}
		length := int64(be.Uint32(hdr))
		switch string(hdr[4:]) {
		case "eXIf":
			if exif, ok := readAt(r, pos+8, length, size); ok {
				info.CapturedAt = exifTime(exif)
			}
			return info, nil
		case "IEND":
			return info, nil
		}
		pos += 12 + length
	}
	return info, nil
}

// readJPEG walks the markers up to the first frame header (SOFn), reading
// the Exif APP1 segment on the way.
func readJPEG(r io.ReaderAt, size int64) (Info, error) {
	be := binary.BigEndian
	var captured time.Time
	pos := int64(2) // after SOI
	seg := make([]byte, 4)
	for {
		if _, err := r.ReadAt(seg, pos); err != nil {
			return Info{}, err
		}
		if seg[0] != 0xff {
			return Info{}, errors.New("JPEG marker expected")
		}
		marker := seg[1]
		switch {
		case marker == 0xff: // fill byte
			pos++
			continue
		case marker == 0x01 || marker >= 0xd0 && marker <= 0xd7: // no length
			pos += 2
			continue
		case marker == 0xd9 || marker == 0xda: // EOI, SOS: no frame header before the data
			return Info{}, errors.New("JPEG without frame header")
		}
		length := int64(be.Uint16(seg[2:]))
		if length < 2 {
			return Info{}, errors.New("JPEG segment too short")
		}
		switch {
		case isSOF(marker):
			sof := make([]byte, 5)
			if _, err := r.ReadAt(sof, pos+4); err != nil {
				return Info{}, err
			}
			return Info{
				Width: int(be.Uint16(sof[3:])), Height: int(be.Uint16(sof[1:])), CapturedAt: captured,
			}, nil
		case marker == 0xe1 && captured.IsZero(): // APP1: Exif, or XMP
			if app1, ok := readAt(r, pos+4, length-2, size); ok && bytes.HasPrefix(app1, []byte("Exif\x00\x00")) {
				captured = exifTime(app1)
			}
		}
		pos += 2 + length
	}
}

// isSOF tells the frame header markers SOF0–SOF15 from DHT, JPG and DAC,
// which share their range.
func isSOF(m byte) bool {
	return m >= 0xc0 && m <= 0xcf && m != 0xc4 && m != 0xc8 && m != 0xcc
}

// readWebP reads the image size with the extended image library, and the
// EXIF chunk of an extended WebP.
func readWebP(r io.ReaderAt, size int64) (Info, error) {
	cfg, err := webp.DecodeConfig(io.NewSectionReader(r, 0, size))
	if err != nil {
		return Info{}, err
	}
	info := Info{Width: cfg.Width, Height: cfg.Height}
	hdr := make([]byte, 8)
	for pos := int64(12); pos+8 <= size; {
		if _, err := r.ReadAt(hdr, pos); err != nil {
			break
		}
		length := int64(binary.LittleEndian.Uint32(hdr[4:]))
		if string(hdr[:4]) == "EXIF" {
			if exif, ok := readAt(r, pos+8, length, size); ok {
				info.CapturedAt = exifTime(exif)
			}
			break
		}
		pos += 8 + length + length%2
	}
	return info, nil
}

// maxExifBytes bounds the metadata read into memory.
const maxExifBytes = 1 << 20

// readAt reads n bytes at off of a file of the given size, if they are there
// and not more than maxExifBytes.
func readAt(r io.ReaderAt, off, n, size int64) ([]byte, bool) {
	if n < 0 || n > maxExifBytes || off+n > size {
		return nil, false
	}
	b := make([]byte, n)
	_, err := r.ReadAt(b, off)
	return b, err == nil
}
