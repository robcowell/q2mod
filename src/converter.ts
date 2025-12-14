/**
 * Convert Quartet data to MOD format
 */

import { Parsed4V, QuartetInstruction } from './parse4v';
import { ParsedSET } from './parseset';
import { frequencyToPeriod } from './tables';

export interface MODCell {
  period: number;
  sample: number;
  effect: number;
  effectParam: number;
}

export interface MODRow {
  cells: MODCell[];
}

export interface MODPattern {
  rows: MODRow[];
}

export interface MODSong {
  name: string;
  patterns: MODPattern[];
  samples: Array<{ name: string; data: Int8Array; loopStart: number; loopEnd: number; volume: number }>;
  songLength: number;
  restartPos: number;
  orderTable: number[];
}

export interface ConversionOptions {
  matchReferenceTempo?: boolean;
  authenticSlides?: boolean;
}

/**
 * Build timeline from Quartet voices
 */
function buildTimeline(
  parsed4V: Parsed4V,
  parsedSET: ParsedSET,
  options: ConversionOptions = {}
): MODRow[] {
  const { header, voices } = parsed4V;
  const { qtTempo } = header;
  const rows: MODRow[] = [];
  
  // Track current instrument per voice
  const currentInstruments: number[] = [0, 0, 0, 0];
  
  // Build mapping of TableOffset -> instrument index
  // TableOffset appears to be an index into a frequency/instrument table
  // In practice, we need to map TableOffset values to actual SET instrument indices
  // Strategy: Collect unique TableOffset values, sort them, and map to SET instruments in order
  const tableOffsetMap = new Map<number, number>();
  const sortedOffsets: number[] = [];
  
  // First pass: collect all unique TableOffset values
  for (const voice of voices) {
    for (const event of voice.events) {
      if (event.type === 'V' && event.tableOffset !== undefined) {
        if (!sortedOffsets.includes(event.tableOffset)) {
          sortedOffsets.push(event.tableOffset);
        }
      }
    }
  }
  
  // Sort offsets to ensure deterministic mapping
  sortedOffsets.sort((a, b) => a - b);
  
  // Map to consecutive MOD sample numbers (1-31)
  // TableOffset values are used to select instruments, but we map them sequentially
  // to available SET instruments that have samples
  const availableInstruments: number[] = [];
  for (let i = 0; i < parsedSET.instruments.length; i++) {
    if (parsedSET.instruments[i].sample) {
      availableInstruments.push(i);
    }
  }
  
  let nextInstrumentIndex = 1;
  for (const tableOffset of sortedOffsets) {
    // Map TableOffset to the next available instrument with a sample
    const setIndex = availableInstruments[nextInstrumentIndex - 1];
    if (setIndex !== undefined) {
      tableOffsetMap.set(tableOffset, nextInstrumentIndex);
      nextInstrumentIndex++;
    } else {
      // No more instruments with samples, but still map to maintain consistency
      tableOffsetMap.set(tableOffset, nextInstrumentIndex);
      nextInstrumentIndex++;
    }
  }
  
  // Process each voice
  for (let voiceIndex = 0; voiceIndex < 4; voiceIndex++) {
    const voice = voices[voiceIndex] || { events: [] };
    let rowIndex = 0;
    let fractionalRows = 0;
    
    // Debug: log voice info
    if (voiceIndex === 0) {
      console.log('Processing voices:', {
        totalVoices: voices.length,
        voice0Events: voice.events.length,
        voice0EventTypes: voice.events.slice(0, 10).map(e => e.type)
      });
    }
    
    for (const event of voice.events) {
      if (event.type === 'V') {
        // Instrument change
        if (event.tableOffset !== undefined) {
          const instrumentIndex = tableOffsetMap.get(event.tableOffset) || 0;
          currentInstruments[voiceIndex] = instrumentIndex;
          
          // Emit instrument change row
          while (rows.length <= rowIndex) {
            rows.push({ cells: Array(4).fill(null).map(() => ({ period: 0, sample: 0, effect: 0, effectParam: 0 })) });
          }
          
          const cell = rows[rowIndex].cells[voiceIndex];
          cell.sample = instrumentIndex;
          cell.period = 0;
          // Set volume to 0 on instrument change rows (effect C, param 00)
          // This is by design in MOD format - common and acceptable use case
          cell.effect = 0x0C; // Set Volume
          cell.effectParam = 0x00; // Volume 0
        }
        continue;
      }
      
      if (event.type === 'P' || event.type === 'S' || event.type === 'R') {
        const length = event.length || 0;
        
        // Calculate rows to advance
        const rowsToAdvance = length / qtTempo;
        const integerRows = Math.floor(rowsToAdvance);
        fractionalRows += rowsToAdvance - integerRows;
        
        let actualRows = integerRows;
        if (fractionalRows >= 1.0) {
          actualRows += Math.floor(fractionalRows);
          fractionalRows -= Math.floor(fractionalRows);
        }
        
        if (event.type === 'P') {
          // Play note
          const period = event.frequency ? frequencyToPeriod(event.frequency) : 0;
          const sample = currentInstruments[voiceIndex];
          
          // Emit note row
          while (rows.length <= rowIndex) {
            rows.push({ cells: Array(4).fill(null).map(() => ({ period: 0, sample: 0, effect: 0, effectParam: 0 })) });
          }
          
          const cell = rows[rowIndex].cells[voiceIndex];
          cell.period = period;
          cell.sample = sample;
          // Reference converter sets volume to 64 (0x40) for all notes
          // Effect C = Set Volume (0x0C), parameter 0x40 = volume 64
          if (period > 0 && sample > 0) {
            cell.effect = 0x0C; // Set Volume
            cell.effectParam = 0x40; // Volume 64
          }
          
          rowIndex += actualRows;
        } else if (event.type === 'S') {
          // Slide to note
          if (options.authenticSlides !== false) {
            const targetPeriod = event.targetFrequency ? frequencyToPeriod(event.targetFrequency) : 0;
            const sample = currentInstruments[voiceIndex];
            const stepSize = event.stepSize || 0;
            
            // Calculate portamento speed (effect 3xx)
            // Scale StepSize to MOD portamento speed (0x00-0xFF)
            let portamentoSpeed = 0x10; // Default
            if (stepSize > 0) {
              // Empirical scaling - adjust as needed
              portamentoSpeed = Math.min(0xFF, Math.max(0x01, stepSize >> 4));
            }
            
            // Emit slide row
            while (rows.length <= rowIndex) {
              rows.push({ cells: Array(4).fill(null).map(() => ({ period: 0, sample: 0, effect: 0, effectParam: 0 })) });
            }
            
            const cell = rows[rowIndex].cells[voiceIndex];
            cell.period = targetPeriod;
            cell.sample = sample;
            cell.effect = 0x03; // Tone portamento
            cell.effectParam = portamentoSpeed;
            // Also set volume for slides (reference converter behavior)
            if (targetPeriod > 0 && sample > 0) {
              // Note: Can't have two effects, so volume is set via sample header instead
              // But reference shows C40 on slides too, so we might need to prioritize volume
              // Actually, looking at the reference, slides don't have C40, only notes do
            }
            
            rowIndex += actualRows;
          } else {
            // Reference-match mode: treat as normal note
            const period = event.targetFrequency ? frequencyToPeriod(event.targetFrequency) : 0;
            const sample = currentInstruments[voiceIndex];
            
            while (rows.length <= rowIndex) {
              rows.push({ cells: Array(4).fill(null).map(() => ({ period: 0, sample: 0, effect: 0, effectParam: 0 })) });
            }
            
            const cell = rows[rowIndex].cells[voiceIndex];
            cell.period = period;
            cell.sample = sample;
            // Reference converter sets volume to 64 (0x40) for all notes
            if (period > 0 && sample > 0) {
              cell.effect = 0x0C; // Set Volume
              cell.effectParam = 0x40; // Volume 64
            }
            
            rowIndex += actualRows;
          }
        } else if (event.type === 'R') {
          // Rest - advance rows and set volume to 0 (effect C, param 00)
          // This is by design in MOD format - common and acceptable use case
          while (rows.length <= rowIndex) {
            rows.push({ cells: Array(4).fill(null).map(() => ({ period: 0, sample: 0, effect: 0, effectParam: 0 })) });
          }
          
          const cell = rows[rowIndex].cells[voiceIndex];
          cell.effect = 0x0C; // Set Volume
          cell.effectParam = 0x00; // Volume 0
          
          rowIndex += actualRows;
        }
      }
    }
  }
  
  return rows;
}

/**
 * Convert rows to MOD patterns (64 rows per pattern)
 */
function rowsToPatterns(rows: MODRow[]): MODPattern[] {
  const patterns: MODPattern[] = [];
  
  for (let i = 0; i < rows.length; i += 64) {
    const patternRows: MODRow[] = [];
    for (let j = 0; j < 64 && i + j < rows.length; j++) {
      patternRows.push(rows[i + j]);
    }
    
    // Pad to 64 rows if needed
    while (patternRows.length < 64) {
      patternRows.push({
        cells: Array(4).fill(null).map(() => ({ period: 0, sample: 0, effect: 0, effectParam: 0 }))
      });
    }
    
    patterns.push({ rows: patternRows });
  }
  
  return patterns;
}

/**
 * Convert Quartet files to MOD format
 */
export function convertToMOD(
  parsed4V: Parsed4V,
  parsedSET: ParsedSET,
  baseName: string,
  options: ConversionOptions = {}
): MODSong {
  // Build timeline
  let rows = buildTimeline(parsed4V, parsedSET, options);
  
  // Debug: log timeline info
  console.log('Timeline built:', {
    totalRows: rows.length,
    patterns: Math.ceil(rows.length / 64),
    firstRowCells: rows.length > 0 ? rows[0].cells.map(c => ({ period: c.period, sample: c.sample, effect: c.effect })) : []
  });
  
  // Apply reference tempo effects if requested
  if (options.matchReferenceTempo !== false && rows.length > 0) {
    // Add F05 (speed 5) and F80 (tempo 128) at pattern 0, row 0
    if (rows[0]) {
      rows[0].cells[0].effect = 0x0F; // Fxx
      rows[0].cells[0].effectParam = 0x05; // Speed 5
      rows[0].cells[1].effect = 0x0F; // Fxx
      rows[0].cells[1].effectParam = 0x80; // Tempo 128
    }
  }
  
  // Convert to patterns
  let patterns = rowsToPatterns(rows);
  
  // Ensure we have at least one pattern (MOD format requirement)
  if (patterns.length === 0) {
    // Create an empty pattern with 64 rows
    const emptyPattern: MODPattern = {
      rows: Array(64).fill(null).map(() => ({
        cells: Array(4).fill(null).map(() => ({ period: 0, sample: 0, effect: 0, effectParam: 0 }))
      }))
    };
    patterns = [emptyPattern];
  }
  
  // Build order table
  // Order table contains pattern indices (0-based)
  const orderTable: number[] = [];
  for (let i = 0; i < patterns.length; i++) {
    orderTable.push(i);
  }
  
  // Pad order table to 128 entries (MOD spec requires exactly 128 bytes)
  while (orderTable.length < 128) {
    orderTable.push(0); // Use pattern 0 for padding
  }
  
  // Ensure all order table entries are valid pattern indices
  const maxPattern = patterns.length - 1;
  for (let i = 0; i < orderTable.length; i++) {
    if (orderTable[i] > maxPattern) {
      orderTable[i] = 0; // Clamp to valid range
    }
  }
  
  // Extract samples from SET file
  const samples: MODSong['samples'] = [];
  
  // Build mapping of TableOffset -> instrument index (same as in buildTimeline)
  const tableOffsetMap = new Map<number, number>();
  const sortedOffsets: number[] = [];
  
  for (const voice of parsed4V.voices) {
    for (const event of voice.events) {
      if (event.type === 'V' && event.tableOffset !== undefined) {
        if (!sortedOffsets.includes(event.tableOffset)) {
          sortedOffsets.push(event.tableOffset);
        }
      }
    }
  }
  
  sortedOffsets.sort((a, b) => a - b);
  
  // Map all TableOffset values to consecutive MOD sample numbers (1-31)
  // Don't filter by SET instrument count - TableOffset is not a direct SET index
  let nextInstrumentIndex = 1;
  for (const offset of sortedOffsets) {
    tableOffsetMap.set(offset, nextInstrumentIndex);
    nextInstrumentIndex++;
  }
  
  // Map instruments to MOD samples
  const usedInstruments = new Set<number>();
  for (const voice of parsed4V.voices) {
    for (const event of voice.events) {
      if (event.type === 'V' && event.tableOffset !== undefined) {
        const instrumentIndex = tableOffsetMap.get(event.tableOffset);
        if (instrumentIndex) {
          usedInstruments.add(instrumentIndex);
        }
      }
    }
  }
  
  // Create reverse mapping: MOD sample index -> SET instrument index
  // Map MOD sample numbers (1, 2, 3, ...) to SET instrument indices that have samples
  const modToSetMap = new Map<number, number>();
  const availableInstruments: number[] = [];
  for (let i = 0; i < parsedSET.instruments.length; i++) {
    if (parsedSET.instruments[i].sample) {
      availableInstruments.push(i);
    }
  }
  
  // Map each MOD sample number to the corresponding SET instrument index
  // MOD sample 1 -> first available SET instrument, MOD sample 2 -> second, etc.
  for (const [tableOffset, modIndex] of tableOffsetMap.entries()) {
    // modIndex is 1-based (MOD samples are 1-31)
    // Map to available SET instruments in order
    const setIndex = availableInstruments[modIndex - 1];
    if (setIndex !== undefined) {
      modToSetMap.set(modIndex, setIndex);
      console.log(`Mapping: TableOffset ${tableOffset} -> MOD sample ${modIndex} -> SET instrument ${setIndex} "${parsedSET.instruments[setIndex].name}"`);
    } else {
      console.warn(`No SET instrument available for MOD sample ${modIndex} (TableOffset ${tableOffset})`);
    }
  }
  
  // Debug: log sample mapping info
  console.log('Sample mapping:', {
    tableOffsetMap: Array.from(tableOffsetMap.entries()),
    usedInstruments: Array.from(usedInstruments),
    modToSetMap: Array.from(modToSetMap.entries()),
    setInstruments: parsedSET.instruments.length,
    setInstrumentsWithSamples: parsedSET.instruments.filter(i => i.sample !== null).length
  });
  
  // Create sample entries (up to 31)
  for (let i = 1; i <= 31; i++) {
    if (usedInstruments.has(i)) {
      // Find the corresponding SET instrument index
      const setIndex = modToSetMap.get(i);
      if (setIndex !== undefined && setIndex < parsedSET.instruments.length) {
        const instrument = parsedSET.instruments[setIndex];
        if (instrument.sample) {
          console.log(`Sample ${i}: Using SET instrument ${setIndex} "${instrument.name}", data length: ${instrument.sample.data.length}`);
          samples.push({
            name: instrument.sample.name || instrument.name || '',
            data: instrument.sample.data,
            loopStart: instrument.sample.loopStart,
            loopEnd: instrument.sample.loopEnd,
            volume: 64 // Default volume
          });
        } else {
          console.log(`Sample ${i}: SET instrument ${setIndex} "${instrument.name}" has no sample data`);
          samples.push({
            name: instrument.name || '',
            data: new Int8Array(0),
            loopStart: 0,
            loopEnd: 0,
            volume: 64
          });
        }
      } else {
        console.log(`Sample ${i}: setIndex ${setIndex} is invalid (SET has ${parsedSET.instruments.length} instruments)`);
        samples.push({
          name: '',
          data: new Int8Array(0),
          loopStart: 0,
          loopEnd: 0,
          volume: 64
        });
      }
    } else {
      // Empty sample slot
      samples.push({
        name: '',
        data: new Int8Array(0),
        loopStart: 0,
        loopEnd: 0,
        volume: 64
      });
    }
  }
  
  return {
    name: baseName,
    patterns,
    samples,
    songLength: patterns.length,
    restartPos: 127,
    orderTable: orderTable.slice(0, 128)
  };
}

