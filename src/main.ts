/**
 * Main UI and conversion orchestration
 */

import { parse4V } from './parse4v';
import { parseSET } from './parseset';
import { convertToMOD } from './converter';
import { writeMOD } from './modwriter';
import { QuartetPreviewPlayer } from './preview';
import JSZip from 'jszip';

interface FilePair {
  name: string;
  setFile: File | null;
  fourVFile: File | null;
  status: 'pending' | 'processing' | 'success' | 'error';
  error?: string;
  modData?: Uint8Array;
}

class ConverterApp {
  private filePairs: Map<string, FilePair> = new Map();
  private dropZone: HTMLElement;
  private fileInput: HTMLInputElement;
  private fileList: HTMLElement;
  private convertBtn: HTMLButtonElement;
  private clearBtn: HTMLButtonElement;
  private matchTempoCheckbox: HTMLInputElement;
  private authenticSlidesCheckbox: HTMLInputElement;
  private previewPlayer: QuartetPreviewPlayer;
  private currentlyPlaying: string | null = null;
  
  constructor() {
    this.dropZone = document.getElementById('dropZone')!;
    this.fileInput = document.getElementById('fileInput') as HTMLInputElement;
    this.fileList = document.getElementById('fileList')!;
    this.convertBtn = document.getElementById('convertBtn') as HTMLButtonElement;
    this.clearBtn = document.getElementById('clearBtn') as HTMLButtonElement;
    this.matchTempoCheckbox = document.getElementById('matchTempo') as HTMLInputElement;
    this.authenticSlidesCheckbox = document.getElementById('authenticSlides') as HTMLInputElement;
    
    this.previewPlayer = new QuartetPreviewPlayer();
    this.previewPlayer.setOnPlaybackStateChange((isPlaying) => {
      this.updateUI();
    });
    
    this.setupEventListeners();
  }
  
  private setupEventListeners() {
    // Drop zone click
    this.dropZone.addEventListener('click', () => {
      this.fileInput.click();
    });
    
    // File input change
    this.fileInput.addEventListener('change', (e) => {
      const files = (e.target as HTMLInputElement).files;
      if (files) {
        this.handleFiles(Array.from(files));
      }
    });
    
    // Drag and drop
    this.dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      this.dropZone.classList.add('dragover');
    });
    
    this.dropZone.addEventListener('dragleave', () => {
      this.dropZone.classList.remove('dragover');
    });
    
    this.dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      this.dropZone.classList.remove('dragover');
      if (!e.dataTransfer) return;
      const files = Array.from(e.dataTransfer.files);
      this.handleFiles(files);
    });
    
    // Convert button
    this.convertBtn.addEventListener('click', () => {
      this.convertAll();
    });
    
    // Clear button
    this.clearBtn.addEventListener('click', () => {
      this.clear();
    });
  }
  
  private handleFiles(files: File[]) {
    for (const file of files) {
      const name = file.name.toUpperCase();
      const baseName = name.replace(/\.(SET|4V)$/, '');
      
      if (!this.filePairs.has(baseName)) {
        this.filePairs.set(baseName, {
          name: baseName,
          setFile: null,
          fourVFile: null,
          status: 'pending'
        });
      }
      
      const pair = this.filePairs.get(baseName)!;
      
      if (name.endsWith('.SET')) {
        pair.setFile = file;
      } else if (name.endsWith('.4V')) {
        pair.fourVFile = file;
      }
    }
    
    this.updateUI();
  }
  
  private updateUI() {
    this.fileList.innerHTML = '';
    
    let hasPairs = false;
    
    for (const pair of this.filePairs.values()) {
      if (pair.setFile || pair.fourVFile) {
        hasPairs = true;
        const div = document.createElement('div');
        div.className = 'file-pair';
        
        const info = document.createElement('div');
        info.className = 'file-pair-info';
        
        const name = document.createElement('div');
        name.className = 'file-pair-name';
        name.textContent = pair.name;
        
        const files = document.createElement('div');
        files.className = 'file-pair-files';
        const fileList: string[] = [];
        if (pair.setFile) fileList.push('✓ SET');
        if (pair.fourVFile) fileList.push('✓ 4V');
        if (!pair.setFile) fileList.push('✗ SET');
        if (!pair.fourVFile) fileList.push('✗ 4V');
        files.textContent = fileList.join(' • ');
        
        info.appendChild(name);
        info.appendChild(files);
        
        const actions = document.createElement('div');
        actions.className = 'file-pair-actions';
        actions.style.display = 'flex';
        actions.style.gap = '10px';
        actions.style.alignItems = 'center';
        
        // Preview button
        if (pair.setFile && pair.fourVFile) {
          const previewBtn = document.createElement('button');
          previewBtn.className = 'btn-preview';
          previewBtn.textContent = this.currentlyPlaying === pair.name ? '⏹ Stop' : '▶ Preview';
          previewBtn.style.padding = '6px 12px';
          previewBtn.style.fontSize = '0.85em';
          previewBtn.addEventListener('click', () => {
            this.togglePreview(pair.name, pair.setFile!, pair.fourVFile!);
          });
          actions.appendChild(previewBtn);
        }
        
        const status = document.createElement('div');
        status.className = `file-pair-status status-${pair.status}`;
        
        if (pair.status === 'pending') {
          status.textContent = 'Pending';
        } else if (pair.status === 'processing') {
          status.textContent = 'Processing...';
        } else if (pair.status === 'success') {
          status.textContent = '✓ Ready';
        } else if (pair.status === 'error') {
          status.textContent = `✗ ${pair.error || 'Error'}`;
        }
        
        actions.appendChild(status);
        div.appendChild(info);
        div.appendChild(actions);
        this.fileList.appendChild(div);
      }
    }
    
    this.convertBtn.disabled = !hasPairs;
  }
  
  private async convertAll() {
    const pairsToConvert = Array.from(this.filePairs.values()).filter(
      p => p.setFile && p.fourVFile && p.status !== 'processing'
    );
    
    if (pairsToConvert.length === 0) {
      return;
    }
    
    const options = {
      matchReferenceTempo: this.matchTempoCheckbox.checked,
      authenticSlides: this.authenticSlidesCheckbox.checked
    };
    
    for (const pair of pairsToConvert) {
      pair.status = 'processing';
      this.updateUI();
      
      try {
        const setArrayBuffer = await pair.setFile!.arrayBuffer();
        const fourVArrayBuffer = await pair.fourVFile!.arrayBuffer();
        
        const parsedSET = parseSET(setArrayBuffer);
        const parsed4V = parse4V(fourVArrayBuffer);
        
        const modSong = convertToMOD(parsed4V, parsedSET, pair.name, options);
        const modData = writeMOD(modSong);
        
        pair.modData = modData;
        pair.status = 'success';
      } catch (error) {
        pair.status = 'error';
        pair.error = error instanceof Error ? error.message : 'Unknown error';
      }
      
      this.updateUI();
    }
    
    // Download files (single file directly, multiple files as ZIP)
    const successfulPairs = pairsToConvert.filter(p => p.status === 'success' && p.modData);
    
    if (successfulPairs.length === 0) {
      alert('No files to download');
      return;
    }
    
    if (successfulPairs.length === 1) {
      // Single file: download directly
      const pair = successfulPairs[0];
      // Convert Uint8Array to ArrayBuffer for Blob constructor
      // Create a new ArrayBuffer to ensure proper type (not SharedArrayBuffer)
      const arrayBuffer = new ArrayBuffer(pair.modData!.length);
      const view = new Uint8Array(arrayBuffer);
      view.set(pair.modData!);
      const blob = new Blob([arrayBuffer], { type: 'audio/mod' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${pair.name}.mod`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } else {
      // Multiple files: create ZIP
      await this.downloadZIP(successfulPairs);
    }
  }
  
  private async downloadZIP(successfulPairs: FilePair[]) {
    const zip = new JSZip();
    
    for (const pair of successfulPairs) {
      if (pair.modData) {
        zip.file(`${pair.name}.mod`, pair.modData);
      }
    }
    
    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'quartet-converted.zip';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
  
  private async togglePreview(name: string, setFile: File, fourVFile: File): Promise<void> {
    if (this.currentlyPlaying === name) {
      // Stop playback
      this.previewPlayer.stop();
      this.currentlyPlaying = null;
      this.updateUI();
      return;
    }

    // Stop any currently playing preview
    if (this.currentlyPlaying) {
      this.previewPlayer.stop();
    }

    try {
      const setArrayBuffer = await setFile.arrayBuffer();
      const fourVArrayBuffer = await fourVFile.arrayBuffer();
      
      const parsedSET = parseSET(setArrayBuffer);
      const parsed4V = parse4V(fourVArrayBuffer);
      
      this.currentlyPlaying = name;
      await this.previewPlayer.play(parsed4V, parsedSET);
      this.updateUI();
    } catch (error) {
      console.error('Preview error:', error);
      alert('Preview failed: ' + (error instanceof Error ? error.message : 'Unknown error'));
      this.currentlyPlaying = null;
      this.updateUI();
    }
  }

  private clear() {
    if (this.currentlyPlaying) {
      this.previewPlayer.stop();
      this.currentlyPlaying = null;
    }
    this.filePairs.clear();
    this.fileInput.value = '';
    this.updateUI();
  }
}

// Initialize app when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    new ConverterApp();
  });
} else {
  new ConverterApp();
}

