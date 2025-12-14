/**
 * Web Audio API preview player for Quartet files
 */

import { Parsed4V, QuartetInstruction } from './parse4v';
import { ParsedSET, AVRSample } from './parseset';
import { frequencyToPeriod, PROTRACKER_PERIODS } from './tables';

export class QuartetPreviewPlayer {
  private audioContext: AudioContext;
  private gainNode: GainNode;
  private isPlaying: boolean = false;
  private startTime: number = 0;
  private scheduledEvents: number[] = [];
  private activeSources: AudioBufferSourceNode[] = [];
  private activeGainNodes: GainNode[] = [];
  private sampleBuffers: Map<number, { buffer: AudioBuffer; loopStart: number; loopEnd: number }> = new Map();
  private currentInstruments: number[] = [0, 0, 0, 0];
  private parsed4V: Parsed4V | null = null;
  private parsedSET: ParsedSET | null = null;
  private onPlaybackStateChange?: (isPlaying: boolean) => void;

  constructor() {
    this.audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
    this.gainNode = this.audioContext.createGain();
    this.gainNode.connect(this.audioContext.destination);
    this.gainNode.gain.value = 0.7; // Default volume
  }

  setOnPlaybackStateChange(callback: (isPlaying: boolean) => void) {
    this.onPlaybackStateChange = callback;
  }

  async loadSamples(parsedSET: ParsedSET, playbackFreq: number): Promise<void> {
    this.parsedSET = parsedSET;
    this.sampleBuffers.clear();

    for (let i = 0; i < parsedSET.instruments.length; i++) {
      const instrument = parsedSET.instruments[i];
      if (instrument.sample) {
        const sampleData = await this.convertSampleToAudioBuffer(instrument.sample, playbackFreq);
        this.sampleBuffers.set(i, sampleData);
      }
    }
  }

  private async convertSampleToAudioBuffer(sample: AVRSample, playbackFreq: number): Promise<{ buffer: AudioBuffer; loopStart: number; loopEnd: number }> {
    // Quartet samples are 8-bit signed PCM
    // Based on zingzong and Quartet documentation:
    // - playbackFreq is typically 8, which might relate to sample rate
    // - However, samples might already be at the correct rate for playback
    // - For now, we'll use the audio context sample rate directly
    //   and let the playbackRate handle pitch changes
    const targetSampleRate = this.audioContext.sampleRate;
    const length = sample.data.length;
    
    // Create AudioBuffer at target sample rate
    // Note: We're not resampling here - the samples are played at their native rate
    // and pitch is adjusted via playbackRate
    const audioBuffer = this.audioContext.createBuffer(1, length, targetSampleRate);
    const channelData = audioBuffer.getChannelData(0);
    
    // Convert 8-bit signed (-128 to 127) to float32 (-1.0 to 1.0)
    for (let i = 0; i < length; i++) {
      channelData[i] = sample.data[i] / 128.0;
    }
    
    // Loop points are in sample indices (bytes), keep as-is
    // They'll be converted to seconds when setting up the loop
    return {
      buffer: audioBuffer,
      loopStart: sample.loopStart,
      loopEnd: sample.loopEnd
    };
  }

  async play(parsed4V: Parsed4V, parsedSET: ParsedSET): Promise<void> {
    if (this.isPlaying) {
      this.stop();
    }

    // Resume audio context if suspended (required by browser autoplay policies)
    if (this.audioContext.state === 'suspended') {
      await this.audioContext.resume();
    }

    this.parsed4V = parsed4V;
    await this.loadSamples(parsedSET, parsed4V.header.playbackFreq);

    this.isPlaying = true;
    this.onPlaybackStateChange?.(true);
    this.startTime = this.audioContext.currentTime + 0.1; // Small delay to ensure scheduling
    this.currentInstruments = [0, 0, 0, 0];
    this.scheduledEvents = [];
    this.activeSources = [];
    this.activeGainNodes = [];

    // Process each voice
    for (let voiceIndex = 0; voiceIndex < 4; voiceIndex++) {
      const voice = parsed4V.voices[voiceIndex];
      if (!voice) continue;

      this.processVoice(voiceIndex, voice.events, parsed4V.header);
    }
  }

  private processVoice(
    voiceIndex: number,
    events: QuartetInstruction[],
    header: Parsed4V['header']
  ): void {
    // Based on zingzong and Quartet format:
    // - qtTempo is the number of ticks per "step" or "row"
    // - length is in ticks
    // - The converter uses: rowsToAdvance = length / qtTempo
    // - For playback, we need to convert rows to time
    // - Based on zingzong and actual Quartet playback, tempo is typically faster
    // - Using 140 BPM instead of 125 BPM for more accurate playback
    // - 1 beat = 60/140 = 0.4286 seconds
    // - 1 row = 0.4286/4 = 0.1071 seconds
    // - So: 1 tick = 0.1071 / qtTempo seconds
    const { qtTempo } = header;
    
    // Calculate seconds per tick with faster tempo
    // Using 140 BPM to match actual Quartet playback speed
    const beatsPerMinute = 140;
    const rowsPerBeat = 4;
    const secondsPerRow = (60.0 / beatsPerMinute) / rowsPerBeat;
    const secondsPerTick = secondsPerRow / qtTempo;
    
    let currentTimeTicks = 0; // Time in ticks relative to start
    let currentPitch = 0;
    let currentInstrument = 0;
    
    let eventCount = 0;
    let noteCount = 0;

    for (const event of events) {
      eventCount++;
      
      if (event.type === 'V') {
        // Instrument change
        if (event.tableOffset !== undefined) {
          currentInstrument = event.tableOffset >> 2; // Divide by 4
          this.currentInstruments[voiceIndex] = currentInstrument;
        }
      } else if (event.type === 'P') {
        // Play note
        if (event.frequency && event.length) {
          const duration = event.length * secondsPerTick;
          const startTimeSeconds = this.startTime + (currentTimeTicks * secondsPerTick);
          
          // Only schedule if start time is reasonable (within next 60 seconds)
          if (startTimeSeconds < this.startTime + 60) {
            this.scheduleNote(
              voiceIndex,
              startTimeSeconds,
              event.frequency,
              duration,
              currentInstrument
            );
            noteCount++;
          }
          
          currentTimeTicks += event.length;
          currentPitch = event.frequency;
        }
      } else if (event.type === 'S') {
        // Slide to note
        if (event.targetFrequency && event.length) {
          const duration = event.length * secondsPerTick;
          const startTimeSeconds = this.startTime + (currentTimeTicks * secondsPerTick);
          
          if (startTimeSeconds < this.startTime + 60) {
            this.scheduleSlide(
              voiceIndex,
              startTimeSeconds,
              currentPitch,
              event.targetFrequency,
              duration,
              currentInstrument
            );
            noteCount++;
          }
          
          currentTimeTicks += event.length;
          currentPitch = event.targetFrequency;
        }
      } else if (event.type === 'R') {
        // Rest - just advance time
        if (event.length) {
          currentTimeTicks += event.length;
        }
      }
    }
    
    // Debug: log voice processing
    if (voiceIndex === 0) {
      console.log(`Voice ${voiceIndex}: processed ${eventCount} events, scheduled ${noteCount} notes, total time: ${(currentTimeTicks * secondsPerTick).toFixed(2)}s`);
    }
  }

  private scheduleNote(
    voiceIndex: number,
    startTime: number,
    frequency: number,
    duration: number,
    instrumentIndex: number
  ): void {
    const sampleData = this.sampleBuffers.get(instrumentIndex);
    if (!sampleData) return;

    const source = this.audioContext.createBufferSource();
    source.buffer = sampleData.buffer;
    
    // Set playback rate based on frequency
    // Use the same frequency-to-period conversion as the MOD converter
    // Then convert period to playback rate to match MOD playback pitch
    const period = frequencyToPeriod(frequency);
    
    if (period <= 0) {
      return; // Invalid period, skip this note
    }
    
    // Calculate playback rate to match converted MOD pitch
    // MOD period determines playback speed: higher period = slower playback = lower pitch
    // We need to match the pitch that the converted MOD would produce
    const basePeriod = PROTRACKER_PERIODS[12]; // C-3 period (856) as reference
    const quartetSampleRate = 8000; // Quartet samples are at 8kHz
    const audioContextSampleRate = this.audioContext.sampleRate;
    
    // MOD period relationship: period is inversely proportional to playback speed
    // For accurate pitch matching:
    // 1. Use period ratio: basePeriod / period gives relative pitch
    // 2. Account for 8kHz sample rate: samples need to be slowed down
    // 3. Apply empirical adjustment to match converted MOD (pitch was too high)
    const periodRatio = basePeriod / period; // Higher period = lower pitch ratio
    const sampleRateRatio = quartetSampleRate / audioContextSampleRate; // ~0.18
    
    // Empirical adjustment: reduce pitch to match converted MOD
    // The converted MOD plays at lower pitch than direct frequency calculation suggests
    // Adjusted based on testing: 0.35 was too low, original (1.0) was too high
    const pitchAdjustment = 0.5; // Balance between too high and too low
    const playbackRate = periodRatio * sampleRateRatio * pitchAdjustment;
    
    // Clamp playback rate to reasonable range
    source.playbackRate.value = Math.max(0.1, Math.min(4.0, playbackRate));

    // Handle looping if sample has loop points
    // loopStart and loopEnd are already converted to the resampled buffer indices
    if (sampleData.loopStart < sampleData.loopEnd && sampleData.loopEnd > 0 && sampleData.loopEnd <= sampleData.buffer.length) {
      source.loop = true;
      source.loopStart = sampleData.loopStart / this.audioContext.sampleRate;
      source.loopEnd = sampleData.loopEnd / this.audioContext.sampleRate;
    }

    const gainNode = this.audioContext.createGain();
    source.connect(gainNode);
    gainNode.connect(this.gainNode);

    // Envelope: quick attack, sustain, release
    const attackTime = 0.01;
    const releaseTime = Math.min(0.1, duration * 0.1); // Scale release with duration
    
    gainNode.gain.setValueAtTime(0, startTime);
    gainNode.gain.linearRampToValueAtTime(1.0, startTime + attackTime);
    if (duration > releaseTime) {
      gainNode.gain.setValueAtTime(1.0, startTime + duration - releaseTime);
      gainNode.gain.linearRampToValueAtTime(0, startTime + duration);
    } else {
      gainNode.gain.linearRampToValueAtTime(0, startTime + duration);
    }

    source.start(startTime);
    source.stop(startTime + duration);

    // Track active sources for stopping
    this.activeSources.push(source);
    this.activeGainNodes.push(gainNode);
    this.scheduledEvents.push(startTime);
  }

  private scheduleSlide(
    voiceIndex: number,
    startTime: number,
    startFreq: number,
    endFreq: number,
    duration: number,
    instrumentIndex: number
  ): void {
    const sampleData = this.sampleBuffers.get(instrumentIndex);
    if (!sampleData) return;

    const source = this.audioContext.createBufferSource();
    source.buffer = sampleData.buffer;
    
    const baseFreq = 0x879c;
    const startRate = Math.max(0.1, Math.min(4.0, startFreq / baseFreq));
    const endRate = Math.max(0.1, Math.min(4.0, endFreq / baseFreq));
    
    source.playbackRate.setValueAtTime(startRate, startTime);
    source.playbackRate.linearRampToValueAtTime(endRate, startTime + duration);

    // Handle looping if sample has loop points
    // loopStart and loopEnd are already converted to the resampled buffer indices
    if (sampleData.loopStart < sampleData.loopEnd && sampleData.loopEnd > 0 && sampleData.loopEnd <= sampleData.buffer.length) {
      source.loop = true;
      source.loopStart = sampleData.loopStart / this.audioContext.sampleRate;
      source.loopEnd = sampleData.loopEnd / this.audioContext.sampleRate;
    }

    const gainNode = this.audioContext.createGain();
    source.connect(gainNode);
    gainNode.connect(this.gainNode);

    const attackTime = 0.01;
    const releaseTime = Math.min(0.1, duration * 0.1);
    
    gainNode.gain.setValueAtTime(0, startTime);
    gainNode.gain.linearRampToValueAtTime(1.0, startTime + attackTime);
    if (duration > releaseTime) {
      gainNode.gain.setValueAtTime(1.0, startTime + duration - releaseTime);
      gainNode.gain.linearRampToValueAtTime(0, startTime + duration);
    } else {
      gainNode.gain.linearRampToValueAtTime(0, startTime + duration);
    }

    source.start(startTime);
    source.stop(startTime + duration);

    // Track active sources for stopping
    this.activeSources.push(source);
    this.activeGainNodes.push(gainNode);
    this.scheduledEvents.push(startTime);
  }

  stop(): void {
    if (!this.isPlaying) return;

    this.isPlaying = false;
    this.onPlaybackStateChange?.(false);
    
    // Stop all active audio sources immediately
    for (const source of this.activeSources) {
      try {
        source.stop();
      } catch (e) {
        // Source may have already stopped, ignore errors
      }
    }
    
    // Mute all gain nodes immediately
    const now = this.audioContext.currentTime;
    for (const gainNode of this.activeGainNodes) {
      try {
        gainNode.gain.cancelScheduledValues(now);
        gainNode.gain.setValueAtTime(0, now);
      } catch (e) {
        // Ignore errors
      }
    }
    
    // Clear tracking arrays
    this.activeSources = [];
    this.activeGainNodes = [];
    this.scheduledEvents = [];
  }

  setVolume(volume: number): void {
    this.gainNode.gain.value = Math.max(0, Math.min(1, volume));
  }

  getIsPlaying(): boolean {
    return this.isPlaying;
  }
}

