/**
 * Parse Quartet .4V file format
 */

export interface Quartet4VHeader {
  playbackFreq: number;
  barMeasurementNote: number;
  qtTempo: number;
  timeSigNumerator: number;
  timeSigDenominator: number;
}

export type InstructionType = 'P' | 'S' | 'R' | 'V' | 'I' | 'l' | 'L' | 'F';

export interface QuartetInstruction {
  type: InstructionType;
  length?: number;
  frequency?: number;
  targetFrequency?: number;
  stepSize?: number;
  tableOffset?: number;
  times?: number;
}

export interface QuartetVoice {
  events: QuartetInstruction[];
}

export interface Parsed4V {
  header: Quartet4VHeader;
  voices: QuartetVoice[];
}

/**
 * Unroll loops in a voice stream
 */
function unrollLoops(events: QuartetInstruction[]): QuartetInstruction[] {
  const result: QuartetInstruction[] = [];
  const loopStack: { start: number; body: QuartetInstruction[] }[] = [];
  let i = 0;
  
  while (i < events.length) {
    const event = events[i];
    
    if (event.type === 'I' || event.type === 'l') {
      // Loop start: push position and start collecting body
      loopStack.push({ start: result.length, body: [] });
      i++;
    } else if (event.type === 'L') {
      // Loop end: unroll the loop
      if (loopStack.length === 0) {
        // No matching loop start, skip
        i++;
        continue;
      }
      
      const loop = loopStack.pop()!;
      const times = event.times || 0;
      
      // We already have one iteration in the output (the body we collected)
      // Append the body 'times' more times
      for (let t = 0; t < times; t++) {
        result.push(...loop.body);
      }
      
      i++;
    } else {
      // Regular event
      if (loopStack.length > 0) {
        // We're inside a loop, collect into loop body
        loopStack[loopStack.length - 1].body.push(event);
        result.push(event); // Also add to result for first iteration
      } else {
        // Not in a loop, add directly
        result.push(event);
      }
      i++;
    }
  }
  
  return result;
}

/**
 * Parse .4V file
 */
export function parse4V(arrayBuffer: ArrayBuffer): Parsed4V {
  const view = new DataView(arrayBuffer);
  let offset = 0;
  
  // Read header (16 bytes = 8 big-endian 16-bit words)
  const playbackFreq = view.getUint16(offset, false);
  offset += 2;
  const barMeasurementNote = view.getUint16(offset, false);
  offset += 2;
  const qtTempo = view.getUint16(offset, false);
  offset += 2;
  const timeSig = view.getUint16(offset, false);
  offset += 2;
  const timeSigNumerator = (timeSig >> 8) & 0xFF;
  const timeSigDenominator = timeSig & 0xFF;
  
  // Skip words 4-7 (should be zero)
  offset += 8;
  
  const header: Quartet4VHeader = {
    playbackFreq,
    barMeasurementNote,
    qtTempo,
    timeSigNumerator,
    timeSigDenominator
  };
  
  // Parse instruction stream (12-byte records)
  const voices: QuartetVoice[] = [];
  let currentVoice: QuartetInstruction[] = [];
  
  // Debug: log header info
  console.log('4V Header:', {
    playbackFreq,
    barMeasurementNote,
    qtTempo,
    timeSigNumerator,
    timeSigDenominator,
    fileSize: arrayBuffer.byteLength,
    dataStartOffset: offset
  });
  
  let instructionCount = 0;
  while (offset + 12 <= arrayBuffer.byteLength) {
    const byte0 = view.getUint8(offset);
    const byte1 = view.getUint8(offset + 1);
    
    // Check if byte0 is 0 and byte1 looks like an instruction type
    // Some Quartet files may have instruction type at byte1 instead of byte0
    let instructionType: string;
    let instructionByte: number;
    let recordStartOffset = offset;
    
    if (byte0 === 0 && byte1 >= 65 && byte1 <= 122) {
      // Instruction type is at byte1 (PUNISH.4V format)
      instructionType = String.fromCharCode(byte1);
      instructionByte = byte1;
      offset = recordStartOffset + 2; // Start reading data from byte 2
    } else if (byte0 >= 65 && byte0 <= 122) {
      // Instruction type is at byte0 (normal case)
      instructionType = String.fromCharCode(byte0);
      instructionByte = byte0;
      offset = recordStartOffset + 1; // Start reading data from byte 1
    } else {
      // Unknown - skip this record
      offset = recordStartOffset + 12;
      continue;
    }
    
    // Debug first few instructions
    if (instructionCount < 10) {
      console.log(`Instruction ${instructionCount} at offset ${offset-1}: byte=0x${instructionByte.toString(16).padStart(2, '0')} (${instructionType})`);
    }
    
    instructionCount++;
    
    let instruction: QuartetInstruction;
    
    switch (instructionType) {
      case 'P': // Play note
        {
          const length = view.getUint16(offset, false);
          offset += 2;
          const frequency = view.getUint32(offset, false);
          offset += 4;
          // Skip to end of 12-byte record
          offset = recordStartOffset + 12;
          instruction = { type: 'P', length, frequency };
        }
        break;
        
      case 'S': // Slide to note
        {
          const length = view.getUint16(offset, false);
          offset += 2;
          const targetFrequency = view.getUint32(offset, false);
          offset += 4;
          const stepSize = view.getUint16(offset, false);
          offset += 2;
          // Skip to end of 12-byte record
          offset = recordStartOffset + 12;
          instruction = { type: 'S', length, targetFrequency, stepSize };
        }
        break;
        
      case 'R': // Rest
        {
          const length = view.getUint16(offset, false);
          offset += 2;
          // Skip frequency and remaining bytes to end of record
          offset = recordStartOffset + 12;
          instruction = { type: 'R', length };
        }
        break;
        
      case 'V': // Voice/instrument change
        {
          // TableOffset is at byte 10-11 (bytes 9-10 if instruction at byte1)
          // Skip to byte 10 of the record
          offset = recordStartOffset + 10;
          const tableOffset = view.getUint16(offset, false);
          offset = recordStartOffset + 12;
          instruction = { type: 'V', tableOffset };
        }
        break;
        
      case 'I':
      case 'l': // Loop start
        {
          // Skip to end of 12-byte record
          offset = recordStartOffset + 12;
          instruction = { type: instructionType as 'I' | 'l' };
        }
        break;
        
      case 'L': // Loop end
        {
          // Times is at byte 9 (byte 8 if instruction at byte0, byte 9 if at byte1)
          // For PUNISH format (instruction at byte1), Times is at byte 9
          offset = recordStartOffset + 9;
          const times = view.getUint8(offset);
          offset = recordStartOffset + 12;
          instruction = { type: 'L', times };
        }
        break;
        
      case 'F': // End voice
        {
          // Skip to end of 12-byte record
          offset = recordStartOffset + 12;
          instruction = { type: 'F' };
        }
        break;
        
      default:
        // Unknown instruction - skip this 12-byte record
        offset = recordStartOffset + 12;
        continue;
    }
    
    if (instruction.type === 'F') {
      // End of current voice
      if (currentVoice.length > 0) {
        voices.push({ events: unrollLoops(currentVoice) });
        currentVoice = [];
      }
    } else {
      currentVoice.push(instruction);
    }
  }
  
  // Add final voice if any events remain
  if (currentVoice.length > 0) {
    voices.push({ events: unrollLoops(currentVoice) });
  }
  
  // Ensure we have 4 voices (pad with empty if needed)
  while (voices.length < 4) {
    voices.push({ events: [] });
  }
  
  // Debug: log parsing results
  console.log('4V Parsing complete:', {
    totalInstructions: instructionCount,
    voicesFound: voices.length,
    voiceEventCounts: voices.map(v => v.events.length),
    totalEvents: voices.reduce((sum, v) => sum + v.events.length, 0)
  });
  
  return { header, voices };
}

