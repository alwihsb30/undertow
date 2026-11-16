interface StoryTrigger {
  id: string;
  minX: number;
  text: string;
  duration: number;
  triggered: boolean;
}

export class NarrativeManager {
  private readonly titleEl: HTMLElement;
  private readonly subtitleEl: HTMLElement;
  private readonly keyHintEl: HTMLElement;
  private readonly endingOverlayEl: HTMLElement;
  private readonly endingLineEl: HTMLElement;
  private readonly endingLabelEl: HTMLElement;
  private readonly replayBtnEl: HTMLButtonElement;

  private readonly triggers: StoryTrigger[] = [
    {
      id: 'zone1',
      minX: 4.0,
      text: '03:14 — The seawall gates were never locked. Everyone simply walked past them.',
      duration: 6.2,
      triggered: false,
    },
    {
      id: 'zone2',
      minX: 45.8,
      text: 'They said the siren was a flood warning. Nobody turned back.',
      duration: 5.8,
      triggered: false,
    },
    {
      id: 'zone3',
      minX: 84.8,
      text: 'If you stand in the open when it hums, the water stops sounding cold.',
      duration: 6.0,
      triggered: false,
    },
    {
      id: 'zone4',
      minX: 128.5,
      text: 'Only one frequency left on the coast.',
      duration: 5.4,
      triggered: false,
    },
  ];

  private subtitleTimer = 0;
  private seenHints = new Set<string>();
  private activeHintKey = '';
  private endingElapsed = 0;
  private endingActive: 'none' | 'silence' | 'undertow' = 'none';

  constructor(onReplay: () => void) {
    this.titleEl = document.getElementById('title-overlay')!;
    this.subtitleEl = document.getElementById('narrative-subtitle')!;
    this.keyHintEl = document.getElementById('key-hint')!;
    this.endingOverlayEl = document.getElementById('ending-overlay')!;
    this.endingLineEl = document.getElementById('ending-line')!;
    this.endingLabelEl = document.getElementById('ending-label')!;
    this.replayBtnEl = document.getElementById('replay-btn') as HTMLButtonElement;
    this.replayBtnEl.addEventListener('click', onReplay);
  }

  public dismissTitle(): void {
    this.titleEl.classList.add('hidden');
  }

  public showTitle(): void {
    this.titleEl.classList.remove('hidden');
  }

  public showSubtitle(text: string, duration = 5.6): void {
    this.subtitleEl.textContent = text;
    this.subtitleEl.classList.add('visible');
    this.subtitleTimer = duration;
  }

  public setKeyHint(id: string, html: string | null): void {
    if (!html) {
      if (this.activeHintKey !== '') {
        this.keyHintEl.classList.remove('visible');
        this.activeHintKey = '';
      }
      return;
    }
    if (this.seenHints.has(id)) return;
    if (this.activeHintKey !== id) {
      this.keyHintEl.innerHTML = html;
      this.keyHintEl.classList.add('visible');
      this.activeHintKey = id;
    }
  }

  public markHintUsed(id: string): void {
    this.seenHints.add(id);
    if (this.activeHintKey === id) {
      this.keyHintEl.classList.remove('visible');
      this.activeHintKey = '';
    }
  }

  public triggerEnding(kind: 'silence' | 'undertow'): void {
    if (this.endingActive !== 'none') return;
    this.endingActive = kind;
    this.endingElapsed = 0;
    this.subtitleEl.classList.remove('visible');
    this.keyHintEl.classList.remove('visible');

    if (kind === 'silence') {
      this.endingLineEl.textContent = 'The signal stopped. The tide kept rising anyway.';
      this.endingLabelEl.textContent = 'ENDING I — SILENCE';
    } else {
      this.endingLineEl.textContent = 'Down here, the noise finally makes sense.';
      this.endingLabelEl.textContent = 'ENDING II — UNDERTOW';
    }
  }

  public update(dt: number, playerX: number, isPlaying: boolean): void {
    if (this.subtitleTimer > 0) {
      this.subtitleTimer -= dt;
      if (this.subtitleTimer <= 0) {
        this.subtitleEl.classList.remove('visible');
      }
    }

    if (isPlaying) {
      for (const tr of this.triggers) {
        if (!tr.triggered && playerX >= tr.minX) {
          tr.triggered = true;
          this.showSubtitle(tr.text, tr.duration);
        }
      }
    }

    if (this.endingActive !== 'none') {
      this.endingElapsed += dt;
      if (this.endingElapsed >= 2.2) {
        this.endingOverlayEl.classList.add('visible');
      }
      if (this.endingElapsed >= 4.2) {
        this.endingLabelEl.classList.add('visible');
      }
      if (this.endingElapsed >= 6.0) {
        this.replayBtnEl.classList.add('visible');
      }
    }
  }

  public reset(): void {
    for (const tr of this.triggers) {
      tr.triggered = false;
    }
    this.subtitleTimer = 0;
    this.subtitleEl.classList.remove('visible');
    this.keyHintEl.classList.remove('visible');
    this.activeHintKey = '';
    this.endingActive = 'none';
    this.endingElapsed = 0;
    this.endingOverlayEl.classList.remove('visible');
    this.endingLabelEl.classList.remove('visible');
    this.replayBtnEl.classList.remove('visible');
  }
}
