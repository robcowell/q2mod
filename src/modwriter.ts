/**
 * Write MOD file format
 */

import { MODSong, MODCell } from './converter';

/**
 * Pack a MOD pattern cell (4 bytes)
 */
function packCell(cell: MODCell): Uint8Array {
  const bytes = new Uint8Array(4);
  
  // Period: 0 means "no note", valid range is 0 or 113-1712 for ProTracker
  // Allow 0 to pass through, but clamp invalid non-zero periods
  let period = cell.period;
  if (period !== 0 && (period < 113 || period > 1712)) {
    period = 0; // Invalid period -> no note
  }
  
  // Sample number: valid range is 0-31
  const sample = Math.max(0, Math.min(31, cell.sample));
  
  // According to MOD spec:
  // Byte 0: high nibble = sample number bits 4-7, low nibble = period bits 8-11
  bytes[0] = ((sample & 0xF0) >> 4) | ((period & 0x0F00) >> 8);
  
  // Byte 1: period bits 0-7
  bytes[1] = (period & 0x00FF);
  
  // Byte 2: high nibble = sample number bits 0-3, low nibble = effect command
  bytes[2] = ((sample & 0x0F) << 4) | (cell.effect & 0x0F);
  
  // Byte 3: effect parameter
  bytes[3] = cell.effectParam & 0xFF;
  
  return bytes;
}

/**
 * Write MOD file
 */
export function writeMOD(song: MODSong): Uint8Array {
  const parts: Uint8Array[] = [];
  
  // 1. Song name (20 bytes)
  const nameBytes = new Uint8Array(20);
  const nameEncoded = new TextEncoder().encode(song.name);
  for (let i = 0; i < Math.min(20, nameEncoded.length); i++) {
    nameBytes[i] = nameEncoded[i];
  }
  parts.push(nameBytes);
  
  // 2. Sample headers (31 * 30 bytes)
  for (let i = 0; i < 31; i++) {
    const sample = song.samples[i] || {
      name: '',
      data: new Int8Array(0),
      loopStart: 0,
      loopEnd: 0,
      volume: 64
    };
    
    const header = new Uint8Array(30);
    
    // Sample name (22 bytes)
    const sampleNameEncoded = new TextEncoder().encode(sample.name);
    for (let j = 0; j < Math.min(22, sampleNameEncoded.length); j++) {
      header[j] = sampleNameEncoded[j];
    }
    
    // Sample length in words (2 bytes, big-endian)
    // For 8-bit samples: 1 word = 2 bytes, so length in words = length in bytes / 2
    // MOD format stores length in 16-bit words (2 bytes per word)
    const lengthWords = Math.floor(sample.data.length / 2);
    header[22] = (lengthWords >> 8) & 0xFF;
    header[23] = lengthWords & 0xFF;
    
    // Finetune (1 byte) - set to 0
    header[24] = 0;
    
    // Volume (1 byte)
    header[25] = sample.volume & 0xFF;
    
    // Loop start in words (2 bytes, big-endian)
    const loopStartWords = Math.floor(sample.loopStart / 2);
    header[26] = (loopStartWords >> 8) & 0xFF;
    header[27] = loopStartWords & 0xFF;
    
    // Loop length in words (2 bytes, big-endian)
    // According to MOD spec: loop length must be >= 2 for a valid loop
    // Very small loops (1-2 words) cause blips, so disable them
    // If loopEnd <= loopStart or loop length < 4 bytes (2 words), set to 0 (no loop)
    let loopLength = 0;
    if (sample.loopEnd > sample.loopStart) {
      loopLength = sample.loopEnd - sample.loopStart;
      // MOD requires loop length >= 2 bytes (1 word) for a valid loop
      // But very small loops (1-2 words) cause audible blips, so require at least 4 bytes (2 words)
      if (loopLength < 4) {
        loopLength = 0;
      }
    }
    const loopLengthWords = Math.floor(loopLength / 2);
    header[28] = (loopLengthWords >> 8) & 0xFF;
    header[29] = loopLengthWords & 0xFF;
    
    parts.push(header);
  }
  
  // 3. Song length (1 byte)
  parts.push(new Uint8Array([song.songLength & 0xFF]));
  
  // 4. Restart position (1 byte)
  parts.push(new Uint8Array([song.restartPos & 0xFF]));
  
  // 5. Order table (128 bytes)
  const orderTable = new Uint8Array(128);
  for (let i = 0; i < 128; i++) {
    orderTable[i] = (song.orderTable[i] || 0) & 0xFF;
  }
  parts.push(orderTable);
  
  // 6. Magic "M.K." (4 bytes)
  // Verify we're at the correct offset (should be 1080 bytes = 0x438)
  const magicOffset = 20 + (31 * 30) + 1 + 1 + 128; // 1080 bytes
  if (parts.reduce((sum, p) => sum + p.length, 0) !== magicOffset) {
    console.warn('MOD file structure warning: magic number not at expected offset');
  }
  parts.push(new TextEncoder().encode('M.K.'));
  
  // 7. Pattern data (N patterns * 1024 bytes each)
  // Each pattern is 64 rows * 4 channels * 4 bytes = 1024 bytes
  if (song.patterns.length === 0) {
    console.warn('MOD file warning: No patterns to write, creating empty pattern');
    // Create an empty pattern
    const emptyPatternData = new Uint8Array(1024);
    parts.push(emptyPatternData);
  } else {
    for (const pattern of song.patterns) {
      const patternData = new Uint8Array(1024);
      let offset = 0;
      
      for (const row of pattern.rows) {
        for (const cell of row.cells) {
          const cellBytes = packCell(cell);
          patternData.set(cellBytes, offset);
          offset += 4;
        }
      }
      
      // Verify we wrote exactly 1024 bytes (64 rows * 4 channels * 4 bytes)
      if (offset !== 1024) {
        console.warn(`MOD file warning: Pattern data size mismatch: ${offset} bytes instead of 1024`);
      }
      
      parts.push(patternData);
    }
  }
  
  // 8. Sample data
  // Write sample data for all 31 samples (even if empty)
  let totalSampleBytes = 0;
  for (let i = 0; i < 31; i++) {
    const sample = song.samples[i] || {
      name: '',
      data: new Int8Array(0),
      loopStart: 0,
      loopEnd: 0,
      volume: 64
    };
    
    // Convert Int8Array to Uint8Array
    // Reference converter: newsample[j]=((unsigned char)(samples[samnr].start[(int)(j/stretch)]))-0x80;
    // Then writes: write(fd,newsample,newlen[i]);
    // In C, writing signed char array writes bytes directly:
    //   signed char 8 -> byte 0x08
    //   signed char -120 -> byte 0x88
    // So we need to convert signed -128..127 to unsigned 0x00..0xFF
    // But the mapping is: signed value -> byte value (not +128)
    // Actually, in C: signed char 8 is stored as byte 0x08 in memory
    // When written, it's written as byte 0x08
    // So we should write: signedValue as unsigned byte (treating -128..127 as 0x00..0xFF)
    const sampleData = new Uint8Array(sample.data.length);
    for (let j = 0; j < sample.data.length; j++) {
      const signedValue = sample.data[j];
      // Convert signed -128..127 to unsigned 0x00..0xFF
      // In C, signed char is stored as two's complement, so:
      //   -128 = 0x80, -1 = 0xFF, 0 = 0x00, 127 = 0x7F
      // But when written as byte, it's written as-is
      // So signed char 8 -> byte 0x08 (not 0x88!)
      // This means we should NOT add 128, but write the signed value directly
      // However, JavaScript Int8Array stores -128 as 0x80, so we need to convert
      sampleData[j] = (signedValue < 0 ? signedValue + 256 : signedValue) & 0xFF;
    }
    totalSampleBytes += sampleData.length;
    parts.push(sampleData);
  }
  
  if (totalSampleBytes === 0) {
    console.warn('MOD file warning: No sample data to write');
  }
  
  // Combine all parts
  let totalLength = 0;
  for (const part of parts) {
    totalLength += part.length;
  }
  
  // Debug logging
  console.log('MOD file structure:', {
    header: 1084,
    patterns: song.patterns.length,
    patternBytes: song.patterns.length * 1024,
    samples: song.samples.length,
    totalSampleBytes: song.samples.reduce((sum, s) => sum + s.data.length, 0),
    totalFileSize: totalLength,
    partsCount: parts.length,
    partsSizes: parts.map(p => p.length)
  });
  
  const result = new Uint8Array(totalLength);
  let resultOffset = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    result.set(part, resultOffset);
    resultOffset += part.length;
    if (i < 10) {
      console.log(`Part ${i}: ${part.length} bytes, total offset: ${resultOffset}`);
    }
  }
  
  console.log(`Final file size: ${result.length} bytes, expected: ${totalLength}`);
  
  return result;
}

