# Quartet → MOD Converter

A web-based converter that transforms Atari ST Quartet music files (`.4V` + `.SET`) into ProTracker MOD format.

## Features

- ✅ Parses Quartet `.4V` files (song/sequence data)
- ✅ Parses Quartet `.SET` files (instrument sets + AVR samples)
- ✅ Converts to standard 4-channel ProTracker MOD format
- ✅ Supports bulk conversion with drag & drop
- ✅ Auto-pairs files by basename
- ✅ Downloads results as ZIP archive
- ✅ Accurate timing and pitch conversion
- ✅ Loop unrolling support
- ✅ Slide/portamento effects (with toggle)

## Usage

1. Install dependencies:
   ```bash
   npm install
   ```

2. Start development server:
   ```bash
   npm run dev
   ```

3. Open browser to `http://localhost:3000`

4. Drag & drop `.4V` and `.SET` files, or click to select

5. Click "Convert All" to process files

6. Download the resulting `.mod` files as a ZIP

## Build

```bash
npm run build
```

## File Format Support

### Quartet .4V Format
- Header parsing (playback frequency, tempo, time signature)
- Instruction types: P (Play), S (Slide), R (Rest), V (Voice), I/l (Loop start), L (Loop end), F (End voice)
- Loop unrolling with repeat counts
- Timing conversion: `rowsToAdvance = Length / qtTempo`

### Quartet .SET Format
- Instrument names (20 instruments max)
- AVR sample parsing (8-bit and 16-bit support)
- Sample loop points
- Signed/unsigned sample conversion

### MOD Output
- ProTracker "M.K." format (4 channels)
- 31 sample headers
- Pattern data (64 rows per pattern)
- Sample data (8-bit signed PCM)

## Conversion Options

- **Match reference tempo**: Adds F05 (speed 5) and F80 (tempo 128) at pattern 0, row 0
- **Authentic slides**: Uses tone portamento (3xx) for slide effects, otherwise treats as normal notes

## Technical Details

- Pure TypeScript/JavaScript implementation
- Uses `DataView` for binary parsing
- Deterministic conversion for reproducible outputs
- Handles fractional row timing with accumulation
- Frequency-to-period mapping using Quartet and ProTracker tables

## License

MIT

