package mediainfo

import (
	"bytes"
	"encoding/binary"
	"regexp"
	"strings"
	"time"
)

// EXIF tags of the capture time.
const (
	tagDateTime            = 0x0132 // IFD0: last change, usually the capture
	tagExifIFD             = 0x8769 // IFD0: pointer to the Exif IFD
	tagDateTimeOriginal    = 0x9003
	tagDateTimeDigitized   = 0x9004
	tagOffsetTime          = 0x9010 // of DateTime
	tagOffsetTimeOriginal  = 0x9011
	tagOffsetTimeDigitized = 0x9012
)

// exifTime returns the capture time recorded in an EXIF payload (a TIFF
// structure, optionally after "Exif\0\0"), or zero. The first of
// DateTimeOriginal, DateTimeDigitized and DateTime that parses wins. Without
// its offset tag, a time is taken as UTC.
func exifTime(b []byte) time.Time {
	b = bytes.TrimPrefix(b, []byte("Exif\x00\x00"))
	if len(b) < 8 {
		return time.Time{}
	}
	var order binary.ByteOrder
	switch string(b[:4]) {
	case "II*\x00":
		order = binary.LittleEndian
	case "MM\x00*":
		order = binary.BigEndian
	default:
		return time.Time{}
	}
	ifd0 := readIFD(b, order, order.Uint32(b[4:]))
	var exif map[uint16][]byte
	if p := ifd0[tagExifIFD]; len(p) == 4 {
		exif = readIFD(b, order, order.Uint32(p))
	}
	for _, c := range [][2][]byte{
		{exif[tagDateTimeOriginal], exif[tagOffsetTimeOriginal]},
		{exif[tagDateTimeDigitized], exif[tagOffsetTimeDigitized]},
		{ifd0[tagDateTime], exif[tagOffsetTime]},
	} {
		if t, ok := parseExifTime(c[0], c[1]); ok {
			return t
		}
	}
	return time.Time{}
}

// readIFD returns the raw values of the ASCII and LONG tags (the only types
// this package reads) in the IFD at offset off. Anything out of bounds is
// left out.
func readIFD(b []byte, order binary.ByteOrder, off uint32) map[uint16][]byte {
	values := map[uint16][]byte{}
	if uint64(off)+2 > uint64(len(b)) {
		return values
	}
	n := int(order.Uint16(b[off:]))
	for i := range n {
		e := uint64(off) + 2 + 12*uint64(i)
		if e+12 > uint64(len(b)) {
			break
		}
		tag, typ, count := order.Uint16(b[e:]), order.Uint16(b[e+2:]), uint64(order.Uint32(b[e+4:]))
		var size uint64
		switch typ {
		case 2: // ASCII
			size = count
		case 4: // LONG
			size = 4 * count
		default:
			continue
		}
		at := e + 8 // values of up to 4 bytes are inline
		if size > 4 {
			at = uint64(order.Uint32(b[e+8:]))
		}
		if at+size > uint64(len(b)) {
			continue
		}
		values[tag] = b[at : at+size]
	}
	return values
}

// parseExifTime parses "2006:01:02 15:04:05" with an optional offset
// "+01:00".
func parseExifTime(dt, offset []byte) (time.Time, bool) {
	s := strings.TrimRight(string(dt), "\x00 ")
	if s == "" {
		return time.Time{}, false
	}
	loc := time.UTC
	if o := strings.TrimRight(string(offset), "\x00 "); o != "" {
		if t, err := time.Parse("-07:00", o); err == nil {
			_, secs := t.Zone()
			loc = time.FixedZone(o, secs)
		}
	}
	t, err := time.ParseInLocation("2006:01:02 15:04:05", s, loc)
	if err != nil {
		return time.Time{}, false
	}
	return t.UTC(), true
}

// namePattern finds a date and time like 20251103-174706 in a file name, as
// Android names screenshots (Screenshot_20251103-174706.png) and screen
// recordings.
var namePattern = regexp.MustCompile(`(?:^|\D)(\d{8})[-_](\d{6})(?:\D|$)`)

// TimeFromName returns the capture time in a file name, taken as UTC, or
// false.
func TimeFromName(name string) (time.Time, bool) {
	m := namePattern.FindStringSubmatch(name)
	if m == nil {
		return time.Time{}, false
	}
	t, err := time.Parse("20060102150405", m[1]+m[2])
	return t, err == nil
}
