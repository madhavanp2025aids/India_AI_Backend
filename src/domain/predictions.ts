import type { BallRecord, PredictionBucket } from "../shared.js";

const BUCKET_ORDER: PredictionBucket[] = ["0-5", "6-10", "11+"];

export function bucketFromRuns(runs: number): PredictionBucket {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

export function bucketToStoredInt(bucket: PredictionBucket): number {
  if (bucket === "0-5") return 0;
  if (bucket === "6-10") return 6;
  return 11;
}

export function storedIntToBucket(val: number): PredictionBucket {
  if (val <= 5) return "0-5";
  if (val <= 10) return "6-10";
  return "11+";
}

export function scorePrediction(
  predicted: PredictionBucket,
  actualRuns: number
): { points: number; isCorrect: boolean; actualBucket: PredictionBucket } {
  const actualBucket = bucketFromRuns(actualRuns);
  const predIdx = BUCKET_ORDER.indexOf(predicted);
  const actualIdx = BUCKET_ORDER.indexOf(actualBucket);
  const diff = Math.abs(predIdx - actualIdx);

  if (diff === 0) {
    return { points: 10, isCorrect: true, actualBucket };
  }
  if (diff === 1) {
    return { points: 3, isCorrect: false, actualBucket };
  }
  return { points: 0, isCorrect: false, actualBucket };
}

export function isOverLocked(
  cycleBalls: BallRecord[],
  innings: number,
  over: number,
  oversLimit: number
): boolean {
  if (over < 1 || over > oversLimit) return true;

  for (const b of cycleBalls) {
    // Already moved to a later innings
    if (b.innings > innings) return true;
    // Any delivery in this over (including wide or no-ball) locks predictions
    if (b.innings === innings && b.over === over) return true;
    // Already moved past this over in the same innings
    if (b.innings === innings && b.over > over) return true;
  }

  return false;
}

export function computeOverRuns(
  cycleBalls: BallRecord[],
  innings: number,
  over: number
): number {
  let total = 0;
  for (const b of cycleBalls) {
    if (b.innings === innings && b.over === over) {
      total += b.runs + b.extras;
    }
  }
  return total;
}
