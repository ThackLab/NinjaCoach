import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { isMobile } from '../lib/platform';
import { currentThemeId, type BackgroundChoice, type BoardId, type PieceSetId, type ThemeId } from '../lib/appearance';

/** A board colour, or 'auto' for the one that comes with the theme. */
export type BoardTheme = BoardId | 'auto';
export type ReviewDepth = 12 | 16 | 20;
export type BoardSize = 50 | 60 | 75 | 85 | 100;

export interface Settings {
  playerName: string;
  /** The avatar friends see (src/lib/avatars.ts); 0 for initials, 1 for the photo. */
  avatar: number;
  /** The player's own photo, as a small JPEG data URL ('' for none). */
  photo: string;
  theme: ThemeId;
  boardTheme: BoardTheme;
  pieceSet: PieceSetId | 'auto';
  /** The picture behind the app, apart from the board ('auto': the theme's own). */
  background: BackgroundChoice;
  textSize: 'm' | 'l' | 'xl';
  /** How big the board is, as a percentage of the most the screen allows. */
  boardSize: BoardSize;
  /** Blue and orange instead of green and red for right and wrong. */
  colorblind: boolean;
  /** Write each square's name on the board. */
  squareNames: boolean;
  reduceMotion: boolean;
  /** Show moves with little piece pictures (♘f3) instead of letters (Nf3). */
  figurines: boolean;
  /** When the last backup was saved, and when the reminder was last put off. */
  lastBackupAt: number;
  backupSnoozedAt: number;
  sound: boolean;
  /** Vibrate on moves and results, where the device can (Android). */
  haptics: boolean;
  /** Keep the screen on while the coach is reviewing, so it doesn't stop when the phone sleeps. */
  keepAwake: boolean;
  /** Keep reviewing with the screen off (Android app: a background service with a notification). */
  lockedReviews: boolean;
  /** Keep the master sheet of analysed games up to date in Downloads/Ninja Coach (Android app). */
  masterSheet: boolean;
  /** Where the master sheet was last written, when, and how many games it held. */
  sheetWhere: string;
  sheetSavedAt: number;
  sheetGames: number;
  coordinates: boolean;
  showLegalMoves: boolean;
  animation: boolean;
  premoves: boolean;
  autoQueen: boolean;
  /** Run the game review automatically after each game. */
  autoReview: boolean;
  /** Analyse the live game in the background so the review is ready sooner. */
  liveAnalysis: boolean;
  reviewDepth: ReviewDepth;
  /** Threads for the interactive analysis engine (only used when multithreading is available). */
  engineThreads: number;
  engineHash: number;
  analysisLines: number;
  showArrows: boolean;
  set: (patch: Partial<Omit<Settings, 'set'>>) => void;
}

export const useSettings = create<Settings>()(
  persist(
    (set) => ({
      playerName: 'You',
      avatar: 0,
      photo: '',
      theme: 'club',
      boardTheme: 'auto',
      pieceSet: 'auto',
      background: 'auto',
      textSize: 'm',
      boardSize: 100,
      colorblind: false,
      squareNames: false,
      reduceMotion: false,
      figurines: true,
      lastBackupAt: 0,
      backupSnoozedAt: 0,
      sound: true,
      haptics: true,
      keepAwake: true,
      lockedReviews: true,
      masterSheet: true,
      sheetWhere: '',
      sheetSavedAt: 0,
      sheetGames: 0,
      coordinates: true,
      showLegalMoves: true,
      animation: true,
      premoves: true,
      autoQueen: false,
      autoReview: true,
      liveAnalysis: true,
      reviewDepth: 16,
      engineThreads: Math.max(1, Math.min(8, (navigator.hardwareConcurrency ?? 2) - 1)),
      engineHash: isMobile ? 32 : 64,
      analysisLines: 3,
      showArrows: true,
      set: (patch) => set(patch),
    }),
    {
      name: 'ninjacoach.settings',
      version: 3,
      // 1.6 replaced six themes: move anyone on one to its replacement. 2.7.6 made boards full
      // size by default: anyone still on the old default (75%) moves up to it.
      migrate: (state, version) => {
        const s = state as Settings;
        if (s?.theme) s.theme = currentThemeId(s.theme);
        if (s && version < 3 && s.boardSize === 75) s.boardSize = 100;
        return s;
      },
    },
  ),
);
