/**
 * ProTracker period table (Amiga periods for C-2 to B-3)
 * These are the standard periods used in MOD files
 */
export const PROTRACKER_PERIODS: number[] = [
  // C-2 to B-2 (octave 2)
  1712, 1616, 1525, 1440, 1357, 1281, 1209, 1141, 1077, 1017, 961, 907,
  // C-3 to B-3 (octave 3)
  856, 808, 762, 720, 678, 640, 604, 570, 538, 508, 480, 453,
  // C-4 to B-4 (octave 4)
  428, 404, 381, 360, 339, 320, 302, 285, 269, 254, 240, 226,
  // C-5 to B-5 (octave 5)
  214, 202, 190, 180, 170, 160, 151, 143, 135, 127, 120, 113
];

/**
 * Note names for period table indexing
 */
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/**
 * Quartet frequency table
 * Based on standard Quartet frequency values
 * These are the 32-bit frequency values used in Quartet files
 */
export const QUARTET_FREQUENCIES: { freq: number; note: string; octave: number }[] = [
  // C-2 to B-2
  { freq: 0x0001306F, note: 'C', octave: 2 },   // ~78223
  { freq: 0x00013A6B, note: 'C#', octave: 2 },
  { freq: 0x000144A7, note: 'D', octave: 2 },
  { freq: 0x00014F25, note: 'D#', octave: 2 },
  { freq: 0x000159E7, note: 'E', octave: 2 },
  { freq: 0x000164EF, note: 'F', octave: 2 },
  { freq: 0x0001703F, note: 'F#', octave: 2 },
  { freq: 0x00017BDA, note: 'G', octave: 2 },
  { freq: 0x000187C2, note: 'G#', octave: 2 },
  { freq: 0x000193FA, note: 'A', octave: 2 },
  { freq: 0x0001A085, note: 'A#', octave: 2 },
  { freq: 0x0001AD66, note: 'B', octave: 2 },
  // C-3 to B-3
  { freq: 0x00009837, note: 'C', octave: 3 },   // ~38967 (alternative C-3)
  { freq: 0x0000A837, note: 'C', octave: 3 },   // ~43063
  { freq: 0x0000AD35, note: 'C#', octave: 3 },
  { freq: 0x0000B253, note: 'D', octave: 3 },
  { freq: 0x0000B792, note: 'D#', octave: 3 },
  { freq: 0x0000BCF3, note: 'E', octave: 3 },
  { freq: 0x0000C277, note: 'F', octave: 3 },
  { freq: 0x0000C81F, note: 'F#', octave: 3 },
  { freq: 0x0000CDED, note: 'G', octave: 3 },
  { freq: 0x0000D3E1, note: 'G#', octave: 3 },
  { freq: 0x0000D9FD, note: 'A', octave: 3 },
  { freq: 0x0000E042, note: 'A#', octave: 3 },
  { freq: 0x0000E6B3, note: 'B', octave: 3 },
  // C-4 to B-4
  { freq: 0x0000541B, note: 'C', octave: 4 },   // ~21531
  { freq: 0x0000569A, note: 'C#', octave: 4 },
  { freq: 0x00005929, note: 'D', octave: 4 },
  { freq: 0x00005BC9, note: 'D#', octave: 4 },
  { freq: 0x00005E79, note: 'E', octave: 4 },
  { freq: 0x0000613B, note: 'F', octave: 4 },
  { freq: 0x0000640F, note: 'F#', octave: 4 },
  { freq: 0x000066F6, note: 'G', octave: 4 },
  { freq: 0x000069F0, note: 'G#', octave: 4 },
  { freq: 0x00006CFE, note: 'A', octave: 4 },
  { freq: 0x00007021, note: 'A#', octave: 4 },
  { freq: 0x00007359, note: 'B', octave: 4 },
  // C-5 to B-5
  { freq: 0x00002A0D, note: 'C', octave: 5 },   // ~10765
  { freq: 0x00002B4D, note: 'C#', octave: 5 },
  { freq: 0x00002C94, note: 'D', octave: 5 },
  { freq: 0x00002DE4, note: 'D#', octave: 5 },
  { freq: 0x00002F3C, note: 'E', octave: 5 },
  { freq: 0x0000309D, note: 'F', octave: 5 },
  { freq: 0x00003207, note: 'F#', octave: 5 },
  { freq: 0x0000337B, note: 'G', octave: 5 },
  { freq: 0x000034F8, note: 'G#', octave: 5 },
  { freq: 0x0000367F, note: 'A', octave: 5 },
  { freq: 0x00003810, note: 'A#', octave: 5 },
  { freq: 0x000039AC, note: 'B', octave: 5 },
];

/**
 * Convert Quartet frequency to ProTracker period
 * Uses logarithmic conversion like the reference q2mod converter
 * BASEFREQ = 0x879c = 34716
 * Formula: note_nr = (12.0/log(2.0) * (log(pitch) - log(BASEFREQ))) + 0.5
 */
const BASEFREQ = 0x879c; // 34716

export function frequencyToPeriod(freq: number): number {
  if (freq <= 0) {
    return 0;
  }
  
  // Calculate semitone offset from base frequency using logarithmic conversion
  const noteNr = Math.round(
    (12.0 / Math.log(2.0)) * (Math.log(freq) - Math.log(BASEFREQ))
  );
  
  // Map to period table (36 semitones starting from C-3 = index 12 in PROTRACKER_PERIODS)
  // The reference converter uses freqtab which starts at C-3 (856) = index 0 in freqtab
  // This corresponds to index 12 in PROTRACKER_PERIODS (C-3)
  let periodIndex = noteNr + 12;
  
  // Handle out of range notes (reference converter handles this too)
  if (periodIndex < 0) {
    periodIndex += 12;
    if (periodIndex < 0) {
      return PROTRACKER_PERIODS[0]; // Too low, use lowest period
    }
  } else if (periodIndex >= PROTRACKER_PERIODS.length) {
    periodIndex -= 12;
    if (periodIndex >= PROTRACKER_PERIODS.length) {
      return PROTRACKER_PERIODS[PROTRACKER_PERIODS.length - 1]; // Too high, use highest period
    }
  }
  
  if (periodIndex >= 0 && periodIndex < PROTRACKER_PERIODS.length) {
    return PROTRACKER_PERIODS[periodIndex];
  }
  
  // Fallback: use C-3 period
  return PROTRACKER_PERIODS[12];
}

