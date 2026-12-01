package app_test

// Small generated media files for upload tests: images of a given size with
// optional EXIF, and MP4/MOV files that consist of headers only. They are
// built here byte by byte, independently of the server's header parsing.

import (
	"bytes"
	"encoding/binary"
	"hash/crc32"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"slices"
	"time"
)

// exifTags are the EXIF fields a test image can carry. Empty fields are left
// out.
type exifTags struct {
	orientation        uint16
	dateTime           string // IFD0 DateTime, "2006:01:02 15:04:05"
	dateTimeOriginal   string // Exif IFD DateTimeOriginal
	offsetTimeOriginal string // Exif IFD OffsetTimeOriginal, "+01:00"
}

// tiffEntry is one IFD entry; value is the raw value bytes.
type tiffEntry struct {
	tag, typ uint16
	count    uint32
	value    []byte
}

func asciiEntry(tag uint16, s string) tiffEntry {
	return tiffEntry{tag: tag, typ: 2, count: uint32(len(s) + 1), value: append([]byte(s), 0)}
}

// tiff returns the EXIF payload: a little-endian TIFF structure with IFD0
// and, when needed, an Exif IFD.
func (e exifTags) tiff() []byte {
	le := binary.LittleEndian
	var exifIFD []tiffEntry
	if e.dateTimeOriginal != "" {
		exifIFD = append(exifIFD, asciiEntry(0x9003, e.dateTimeOriginal))
	}
	if e.offsetTimeOriginal != "" {
		exifIFD = append(exifIFD, asciiEntry(0x9011, e.offsetTimeOriginal))
	}
	var ifd0 []tiffEntry
	if e.orientation != 0 {
		ifd0 = append(ifd0, tiffEntry{tag: 0x0112, typ: 3, count: 1, value: le.AppendUint16(nil, e.orientation)})
	}
	if e.dateTime != "" {
		ifd0 = append(ifd0, asciiEntry(0x0132, e.dateTime))
	}
	if len(exifIFD) > 0 {
		ifd0 = append(ifd0, tiffEntry{tag: 0x8769, typ: 4, count: 1, value: make([]byte, 4)}) // offset set below
	}

	out := []byte("II*\x00\x08\x00\x00\x00")
	first := writeIFD(out, ifd0)
	if len(exifIFD) > 0 {
		exifOffset := uint32(len(first))
		// Patch the pointer: the last entry of IFD0.
		pos := 8 + 2 + 12*(len(ifd0)-1) + 8
		le.PutUint32(first[pos:], exifOffset)
		return writeIFD(first, exifIFD)
	}
	return first
}

// writeIFD appends an IFD at the end of out, its out-of-line values right
// after it.
func writeIFD(out []byte, entries []tiffEntry) []byte {
	le := binary.LittleEndian
	base := len(out)
	dataAt := base + 2 + 12*len(entries) + 4
	var data []byte
	out = le.AppendUint16(out, uint16(len(entries)))
	for _, e := range entries {
		out = le.AppendUint16(out, e.tag)
		out = le.AppendUint16(out, e.typ)
		out = le.AppendUint32(out, e.count)
		if len(e.value) <= 4 {
			v := make([]byte, 4)
			copy(v, e.value)
			out = append(out, v...)
			continue
		}
		out = le.AppendUint32(out, uint32(dataAt+len(data)))
		data = append(data, e.value...)
		if len(data)%2 == 1 {
			data = append(data, 0)
		}
	}
	out = le.AppendUint32(out, 0) // no next IFD
	return append(out, data...)
}

// noiseImage is a w×h image of random pixels.
func noiseImage(w, h int) image.Image {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	b := randomBytes(w * h * 3)
	for i := range w * h {
		img.Set(i%w, i/w, color.RGBA{b[3*i], b[3*i+1], b[3*i+2], 255})
	}
	return img
}

// pngImage is a w×h PNG, with an eXIf chunk when exif is set.
func pngImage(name string, w, h int, exif *exifTags) uploadFile {
	var buf bytes.Buffer
	if err := png.Encode(&buf, noiseImage(w, h)); err != nil {
		panic(err)
	}
	data := buf.Bytes()
	if exif != nil {
		const afterIHDR = 8 + 8 + 13 + 4
		data = slices.Concat(data[:afterIHDR], pngChunk("eXIf", exif.tiff()), data[afterIHDR:])
	}
	return uploadFile{name: name, data: data}
}

func pngChunk(typ string, payload []byte) []byte {
	out := binary.BigEndian.AppendUint32(nil, uint32(len(payload)))
	out = append(out, typ...)
	out = append(out, payload...)
	return binary.BigEndian.AppendUint32(out, crc32.ChecksumIEEE(append([]byte(typ), payload...)))
}

// jpegImage is a w×h JPEG, with an APP1 Exif segment when exif is set.
func jpegImage(name string, w, h int, exif *exifTags) uploadFile {
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, noiseImage(w, h), nil); err != nil {
		panic(err)
	}
	data := buf.Bytes()
	if exif != nil {
		payload := append([]byte("Exif\x00\x00"), exif.tiff()...)
		app1 := binary.BigEndian.AppendUint16([]byte{0xff, 0xe1}, uint16(2+len(payload)))
		data = slices.Concat(data[:2], app1, payload, data[2:])
	}
	return uploadFile{name: name, data: data}
}

// webpImage is a lossless WebP header of w×h pixels followed by random
// bytes; with exif, an extended WebP (VP8X) with an EXIF chunk.
func webpImage(name string, w, h int, exif *exifTags) uploadFile {
	le := binary.LittleEndian
	bits := uint32(w-1) | uint32(h-1)<<14
	vp8l := slices.Concat([]byte{0x2f}, le.AppendUint32(nil, bits), randomBytes(32))
	chunks := riffChunk("VP8L", vp8l)
	if exif != nil {
		vp8x := []byte{0x08, 0, 0, 0} // EXIF flag
		vp8x = append(vp8x, byte(w-1), byte((w-1)>>8), byte((w-1)>>16))
		vp8x = append(vp8x, byte(h-1), byte((h-1)>>8), byte((h-1)>>16))
		chunks = slices.Concat(riffChunk("VP8X", vp8x), chunks, riffChunk("EXIF", exif.tiff()))
	}
	data := slices.Concat([]byte("RIFF"), le.AppendUint32(nil, uint32(4+len(chunks))), []byte("WEBP"), chunks)
	return uploadFile{name: name, data: data}
}

func riffChunk(typ string, payload []byte) []byte {
	out := append([]byte(typ), binary.LittleEndian.AppendUint32(nil, uint32(len(payload)))...)
	out = append(out, payload...)
	if len(payload)%2 == 1 {
		out = append(out, 0)
	}
	return out
}

// video describes a generated MP4 or MOV file. It holds only boxes, no
// decodable frames.
type video struct {
	brand         string // major brand: "isom", "mp42", "qt  ", …
	width, height int    // of the video track; 0×0 and noVideoTrack: none
	seconds       float64
	created       time.Time // zero: no creation time
	noVideoTrack  bool      // only a sound track
	moovAtEnd     bool      // moov after mdat, as without "fast start"
}

func (v video) file(name string) uploadFile {
	be := binary.BigEndian
	const timescale = 600

	ftyp := box("ftyp", []byte(v.brand), be.AppendUint32(nil, 0), []byte(v.brand), []byte("isom"))

	var created uint32
	if !v.created.IsZero() {
		created = uint32(v.created.Unix() + 2082844800) // seconds since 1904
	}
	duration := uint32(v.seconds * timescale)
	mvhd := be.AppendUint32(nil, 0) // version 0, flags
	mvhd = be.AppendUint32(mvhd, created)
	mvhd = be.AppendUint32(mvhd, created)
	mvhd = be.AppendUint32(mvhd, timescale)
	mvhd = be.AppendUint32(mvhd, duration)
	mvhd = be.AppendUint32(mvhd, 0x00010000) // rate
	mvhd = be.AppendUint16(mvhd, 0x0100)     // volume
	mvhd = append(mvhd, make([]byte, 10)...)
	mvhd = append(mvhd, identityMatrix()...)
	mvhd = append(mvhd, make([]byte, 24)...)
	mvhd = be.AppendUint32(mvhd, 2) // next track id

	handler, w, h := "vide", v.width, v.height
	if v.noVideoTrack {
		handler, w, h = "soun", 0, 0
	}
	tkhd := be.AppendUint32(nil, 3) // version 0, enabled and in movie
	tkhd = be.AppendUint32(tkhd, created)
	tkhd = be.AppendUint32(tkhd, created)
	tkhd = be.AppendUint32(tkhd, 1) // track id
	tkhd = be.AppendUint32(tkhd, 0)
	tkhd = be.AppendUint32(tkhd, duration)
	tkhd = append(tkhd, make([]byte, 8+2+2+2+2)...)
	tkhd = append(tkhd, identityMatrix()...)
	tkhd = be.AppendUint32(tkhd, uint32(w)<<16)
	tkhd = be.AppendUint32(tkhd, uint32(h)<<16)

	hdlr := slices.Concat(make([]byte, 8), []byte(handler), make([]byte, 12), []byte("Track\x00"))
	trak := box("trak", box("tkhd", tkhd), box("mdia", box("hdlr", hdlr)))
	moov := box("moov", box("mvhd", mvhd), trak)
	mdat := box("mdat", randomBytes(64))

	if v.moovAtEnd {
		return uploadFile{name: name, data: slices.Concat(ftyp, mdat, moov)}
	}
	return uploadFile{name: name, data: slices.Concat(ftyp, moov, mdat)}
}

func box(typ string, payload ...[]byte) []byte {
	body := slices.Concat(payload...)
	out := binary.BigEndian.AppendUint32(nil, uint32(8+len(body)))
	return append(append(out, typ...), body...)
}

func identityMatrix() []byte {
	be := binary.BigEndian
	var m []byte
	for _, v := range []uint32{0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000} {
		m = be.AppendUint32(m, v)
	}
	return m
}
