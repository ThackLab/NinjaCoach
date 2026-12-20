import { forwardRef, memo, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Config } from 'chessground/config';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import 'chessground/assets/chessground.base.css';
import '../styles/pieces.generated.css';
import { useSettings } from '../state/settings';
import { resolveBoard, resolvePieces } from '../lib/appearance';

export type CgColor = 'white' | 'black';
export type PromotionPiece = 'q' | 'r' | 'b' | 'n';

export interface BoardProps {
  fen: string;
  orientation: CgColor;
  /** Side allowed to move pieces; undefined = nobody. */
  movableColor?: CgColor | 'both';
  /** Legal destinations (from -> tos). */
  dests?: Map<string, string[]>;
  turnColor?: CgColor;
  lastMove?: [string, string];
  check?: boolean;
  shapes?: DrawShape[];
  highlights?: Map<string, string>;
  premovable?: boolean;
  viewOnly?: boolean;
  /** Called after a user move; promotion is resolved first. */
  onMove?: (from: string, to: string, promotion?: PromotionPiece) => void;
  /** Called when a square is tapped (for "spot the pattern" exercises). */
  onSelect?: (square: string) => void;
  /**
   * While looking back through the moves of a game in progress: touching the
   * board calls this (to go back to the game). Nothing is drawn over it.
   */
  backToLive?: () => void;
  /** Free editing (board editor). */
  free?: boolean;
  onChange?: (fen: string) => void;
  className?: string;
  /** Animate this change (default yes); off for a jump to an unrelated position, which would send every piece flying. */
  animate?: boolean;
  /** How long a move takes to slide, in ms. */
  animationMs?: number;
}

export interface BoardHandle {
  playPremove(): boolean;
  cancelPremove(): void;
  api(): Api | null;
}

const PROMO: PromotionPiece[] = ['q', 'n', 'r', 'b'];
const ROLE: Record<PromotionPiece, string> = { q: 'queen', n: 'knight', r: 'rook', b: 'bishop' };

function needsPromotion(fen: string, from: string, to: string): boolean {
  const board = fen.split(' ')[0].split('/');
  const rank = 8 - +from[1];
  const file = from.charCodeAt(0) - 97;
  let col = 0;
  for (const ch of board[rank] ?? '') {
    if (/\d/.test(ch)) col += +ch;
    else {
      if (col === file) return (ch === 'P' && to[1] === '8') || (ch === 'p' && to[1] === '1');
      col++;
    }
  }
  return false;
}

export const Board = memo(
  forwardRef<BoardHandle, BoardProps>(function Board(props, ref) {
    const el = useRef<HTMLDivElement>(null);
    const cg = useRef<Api | null>(null);
    const propsRef = useRef(props);
    propsRef.current = props;
    const settings = useSettings();
    // The visual-aid theme always names the squares; the edge coordinates are then redundant.
    const names = settings.squareNames || settings.theme === 'clear';
    const [promo, setPromo] = useState<{ from: string; to: string; color: CgColor } | null>(null);

    useImperativeHandle(ref, () => ({
      playPremove: () => cg.current?.playPremove() ?? false,
      cancelPremove: () => cg.current?.cancelPremove(),
      api: () => cg.current,
    }));

    const config = (): Config => {
      const p = propsRef.current;
      return {
        fen: p.fen.split(' ')[0],
        orientation: p.orientation,
        turnColor: p.turnColor ?? (p.fen.split(' ')[1] === 'b' ? 'black' : 'white'),
        lastMove: p.lastMove as Key[] | undefined,
        check: p.check,
        coordinates: settings.coordinates && !names,
        viewOnly: p.viewOnly,
        // A board you only look at (stepping through a game, the explorer) jumps straight to each position.
        animation: { enabled: settings.animation && !settings.reduceMotion && p.animate !== false && !p.viewOnly, duration: p.animationMs ?? 180 },
        highlight: { lastMove: true, check: true, custom: p.highlights as Map<Key, string> | undefined },
        movable: {
          free: !!p.free,
          color: p.free ? 'both' : p.movableColor,
          dests: p.free ? undefined : (p.dests as Map<Key, Key[]> | undefined),
          showDests: settings.showLegalMoves,
          events: {
            after: (orig, dest) => {
              const cur = propsRef.current;
              if (cur.free) {
                cur.onChange?.(cg.current!.getFen());
                return;
              }
              if (needsPromotion(cur.fen, orig, dest)) {
                if (useSettings.getState().autoQueen) cur.onMove?.(orig, dest, 'q');
                else setPromo({ from: orig, to: dest, color: cur.fen.split(' ')[1] === 'b' ? 'black' : 'white' });
              } else cur.onMove?.(orig, dest);
            },
          },
        },
        premovable: { enabled: !!p.premovable && settings.premoves },
        draggable: { enabled: true, showGhost: true, deleteOnDropOff: !!p.free },
        selectable: { enabled: true },
        drawable: { enabled: true, visible: true, autoShapes: p.shapes ?? [] },
        events: {
          change: () => propsRef.current.free && propsRef.current.onChange?.(cg.current!.getFen()),
          select: (key) => propsRef.current.onSelect?.(key),
        },
      };
    };

    // chessground binds its input listeners only when it is created, so a
    // view-only board must be rebuilt to become playable (and vice versa).
    useEffect(() => {
      if (!el.current) return;
      cg.current = Chessground(el.current, config());
      return () => {
        cg.current?.destroy();
        cg.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [!!props.viewOnly]);

    // Only reconfigure when something relevant changed, so unrelated re-renders
    // (clock ticks, engine output) never interrupt a drag in progress.
    useEffect(() => {
      if (promo) return;
      cg.current?.set(config());
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
      promo,
      props.fen,
      props.orientation,
      props.movableColor,
      props.dests,
      props.turnColor,
      props.lastMove?.join(''),
      props.check,
      props.shapes,
      props.highlights,
      props.viewOnly,
      props.premovable,
      props.free,
      settings.coordinates,
      names,
      settings.animation,
      settings.reduceMotion,
      settings.showLegalMoves,
      settings.premoves,
    ]);

    const finishPromotion = (piece: PromotionPiece | null) => {
      const p = promo;
      setPromo(null);
      if (!p) return;
      if (piece) props.onMove?.(p.from, p.to, piece);
      else cg.current?.set(config());
    };

    const promoStyle = (() => {
      if (!promo) return undefined;
      const file = promo.to.charCodeAt(0) - 97;
      const col = props.orientation === 'white' ? file : 7 - file;
      const top = (props.orientation === 'white') === (promo.color === 'white');
      return {
        col,
        top,
        style: {
          left: `${col * 12.5}%`,
          top: top ? 0 : undefined,
          bottom: top ? undefined : 0,
          flexDirection: top ? 'column' : 'column-reverse',
        } as const,
      };
    })();

    return (
      <div
        className={`board-wrap theme-${resolveBoard(settings)} ${props.viewOnly ? 'view-only' : ''} ${props.className ?? ''}`}
        data-pieces={resolvePieces(settings)}
      >
        <div ref={el} className="cg-host" />
        {names && <SquareNames orientation={props.orientation} />}
        {props.backToLive && (
          <button
            className="back-to-live"
            onPointerDown={(e) => {
              e.preventDefault();
              props.backToLive?.();
            }}
            onClick={() => props.backToLive?.()}
            aria-label="Back to the game"
          />
        )}
        {promo && (
          <div className="promo-overlay" onClick={() => finishPromotion(null)}>
            <div
              className={`promo-col ${promoStyle!.top ? 'from-top' : 'from-bottom'} ${promoStyle!.col === 0 ? 'edge-left' : promoStyle!.col === 7 ? 'edge-right' : ''}`}
              style={promoStyle!.style}
              role="dialog"
              aria-label="Choose a piece to promote to"
              onClick={(e) => e.stopPropagation()}
            >
              {PROMO.map((p) => (
                <button key={p} className="promo-choice" onClick={() => finishPromotion(p)} aria-label={`Promote to ${ROLE[p]}`}>
                  <piece className={`${promo.color} ${ROLE[p]}`} />
                </button>
              ))}
              <span className="promo-label">Choose promotion</span>
            </div>
          </div>
        )}
      </div>
    );
  }),
);

const FILES = 'abcdefgh';

/** Every square's name, in its corner, for players who want them spelled out. */
function SquareNames({ orientation }: { orientation: CgColor }) {
  const cells = [];
  for (let row = 0; row < 8; row++)
    for (let col = 0; col < 8; col++) {
      const file = orientation === 'white' ? col : 7 - col;
      const rank = orientation === 'white' ? 8 - row : row + 1;
      cells.push(
        <span key={`${row}${col}`} className={(file + rank) % 2 === 1 ? 'on-dark' : 'on-light'}>
          {FILES[file]}
          {rank}
        </span>,
      );
    }
  return (
    <div className="square-names" aria-hidden>
      {cells}
    </div>
  );
}

declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      piece: React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement>;
    }
  }
}
