import type { Direction } from "../input/commands";
import type { Rect } from "./types";

export interface Candidate {
  id: string;
  rect: Rect;
}

interface Axis {
  /** Distance travelled in the requested direction between the two centres. */
  travel: number;
  /** Gap between facing edges along the direction (0 when touching/overlapping). */
  gap: number;
  /** Gap between the rects across the direction (0 when they overlap = "in the beam"). */
  crossGap: number;
  /** Distance between centres across the direction. */
  crossOffset: number;
}

function measure(from: Rect, to: Rect, direction: Direction): Axis {
  const fromCx = from.left + from.width / 2;
  const fromCy = from.top + from.height / 2;
  const toCx = to.left + to.width / 2;
  const toCy = to.top + to.height / 2;
  const horizontal = direction === "left" || direction === "right";

  const crossGap = horizontal
    ? Math.max(0, to.top - (from.top + from.height), from.top - (to.top + to.height))
    : Math.max(0, to.left - (from.left + from.width), from.left - (to.left + to.width));

  switch (direction) {
    case "right":
      return {
        travel: toCx - fromCx,
        gap: Math.max(0, to.left - (from.left + from.width)),
        crossGap,
        crossOffset: Math.abs(toCy - fromCy),
      };
    case "left":
      return {
        travel: fromCx - toCx,
        gap: Math.max(0, from.left - (to.left + to.width)),
        crossGap,
        crossOffset: Math.abs(toCy - fromCy),
      };
    case "down":
      return {
        travel: toCy - fromCy,
        gap: Math.max(0, to.top - (from.top + from.height)),
        crossGap,
        crossOffset: Math.abs(toCx - fromCx),
      };
    case "up":
      return {
        travel: fromCy - toCy,
        gap: Math.max(0, from.top - (to.top + to.height)),
        crossGap,
        crossOffset: Math.abs(toCx - fromCx),
      };
  }
}

/**
 * Picks the target a person would expect to reach by moving `direction` from
 * `from`. Works on measured rectangles, not grid indices.
 *
 * Targets straight ahead (overlapping the origin across the direction of
 * travel) always beat targets off to the side; among each group the nearest
 * wins, with alignment as the tie-breaker.
 */
export function findNext(from: Rect, candidates: Candidate[], direction: Direction): string | null {
  let best: string | null = null;
  let bestScore = Infinity;

  for (const candidate of candidates) {
    const axis = measure(from, candidate.rect, direction);
    // Must actually lie in the requested direction.
    if (axis.travel <= 1) continue;
    // Ignore targets more sideways than forward; they belong to another move.
    if (axis.crossGap > 0 && axis.crossOffset > axis.travel * 2) continue;

    const inBeam = axis.crossGap === 0;
    const score = inBeam
      ? axis.gap + axis.crossOffset * 0.25
      : 100_000 + axis.gap + axis.crossGap * 4 + axis.crossOffset * 0.25;

    if (score < bestScore) {
      bestScore = score;
      best = candidate.id;
    }
  }
  return best;
}

export function contains(rect: Rect, x: number, y: number, tolerance = 0): boolean {
  return (
    x >= rect.left - tolerance &&
    x <= rect.left + rect.width + tolerance &&
    y >= rect.top - tolerance &&
    y <= rect.top + rect.height + tolerance
  );
}

export function distanceToRect(rect: Rect, x: number, y: number): number {
  const dx = Math.max(rect.left - x, 0, x - (rect.left + rect.width));
  const dy = Math.max(rect.top - y, 0, y - (rect.top + rect.height));
  return Math.hypot(dx, dy);
}

/**
 * The target under a point: the smallest one containing it (targets can
 * overlap, and a small one in front of a large one is the one meant), or
 * the nearest within `tolerance` px.
 */
export function pickTarget(candidates: readonly Candidate[], x: number, y: number, tolerance = 0): string | null {
  let nearest: string | null = null;
  let nearestDistance = Infinity;
  let inside: string | null = null;
  let insideArea = Infinity;
  for (const { id, rect } of candidates) {
    if (contains(rect, x, y)) {
      const area = rect.width * rect.height;
      if (area < insideArea) {
        inside = id;
        insideArea = area;
      }
      continue;
    }
    const distance = distanceToRect(rect, x, y);
    if (distance <= tolerance && distance < nearestDistance) {
      nearest = id;
      nearestDistance = distance;
    }
  }
  return inside ?? nearest;
}
