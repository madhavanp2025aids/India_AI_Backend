import type { ExtraType } from "../shared.js";

export interface DeliveryInput {
  innings: 1 | 2;
  runs: number;
  extras: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  wicketType?: string | null;
  bowler: string;
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  isOut: boolean;
}

export interface InningsState {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: number;
  striker: string;
  nonStriker: string;
  nextBatterIndex: number;
  isComplete: boolean;
  endReason: "all_out" | "overs_completed" | "target_chased" | null;
  batters: Record<string, BatterStats>;
}

export interface MatchScorecard {
  currentInnings: 1 | 2;
  innings1: InningsState;
  innings2: InningsState | null;
  target: number | null;
  isMatchComplete: boolean;
  winner: string | null;
}

export interface ScoringConfig {
  teamA: string;
  teamB: string;
  teamAPlayers: string[];
  teamBPlayers: string[];
  oversLimit: number;
  maxWickets?: number;
}

export function isLegalDelivery(extraType: ExtraType | null): boolean {
  return extraType !== "wide" && extraType !== "no_ball";
}

export function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

function createInitialInnings(
  innings: 1 | 2,
  battingTeam: string,
  bowlingTeam: string,
  players: string[]
): InningsState {
  const striker = players[0] ?? "Batter 1";
  const nonStriker = players[1] ?? "Batter 2";
  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: "0.0",
    runRate: 0,
    extras: 0,
    striker,
    nonStriker,
    nextBatterIndex: 2,
    isComplete: false,
    endReason: null,
    batters: {
      [striker]: { name: striker, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false },
      [nonStriker]: { name: nonStriker, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false },
    },
  };
}

function shouldRotateStrike(delivery: DeliveryInput): boolean {
  if (delivery.extraType === "wide") {
    // 1 penalty wide + additional runs ran by batters
    const ranRuns = Math.max(0, delivery.extras - 1);
    return ranRuns % 2 === 1;
  }
  if (delivery.extraType === "no_ball") {
    // 1 penalty no-ball + bat runs + any extra runs ran
    const totalRan = delivery.runs + Math.max(0, delivery.extras - 1);
    return totalRan % 2 === 1;
  }
  // Normal, bye, or leg_bye
  return (delivery.runs + delivery.extras) % 2 === 1;
}

export function applyDelivery(
  state: InningsState,
  delivery: DeliveryInput,
  players: string[],
  oversLimit: number,
  maxWickets: number,
  target: number | null
): {
  nextState: InningsState;
  over: number;
  ballInOver: number;
  strikerAtBall: string;
  nonStrikerAtBall: string;
} {
  if (state.isComplete) {
    throw new Error(`Innings ${state.innings} is already complete`);
  }

  const legal = isLegalDelivery(delivery.extraType);
  // Over and ballInOver are 1-indexed
  const over = Math.floor(state.legalBalls / 6) + 1;
  const ballInOver = (state.legalBalls % 6) + 1;

  const strikerAtBall = state.striker;
  const nonStrikerAtBall = state.nonStriker;

  const batters: Record<string, BatterStats> = { ...state.batters };
  const currentStrikerStats = {
    ...(batters[strikerAtBall] ?? {
      name: strikerAtBall,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      isOut: false,
    }),
  };

  // Bat runs are credited on normal deliveries and no-balls (never on wides/byes/leg-byes)
  const batRuns =
    delivery.extraType === null || delivery.extraType === "no_ball"
      ? delivery.runs
      : 0;

  if (delivery.extraType !== "wide") {
    currentStrikerStats.balls += 1;
  }
  currentStrikerStats.runs += batRuns;
  if (batRuns === 4) currentStrikerStats.fours += 1;
  if (batRuns === 6) currentStrikerStats.sixes += 1;
  if (delivery.isWicket) {
    currentStrikerStats.isOut = true;
  }
  batters[strikerAtBall] = currentStrikerStats;

  const totalRuns = state.runs + delivery.runs + delivery.extras;
  const totalExtras = state.extras + delivery.extras;
  const totalWickets = state.wickets + (delivery.isWicket ? 1 : 0);
  const totalLegalBalls = state.legalBalls + (legal ? 1 : 0);

  let nextStriker = strikerAtBall;
  let nextNonStriker = nonStrikerAtBall;
  let nextBatterIndex = state.nextBatterIndex;

  if (delivery.isWicket && totalWickets < maxWickets) {
    const incoming =
      players[nextBatterIndex] ?? `Batter ${nextBatterIndex + 1}`;
    nextBatterIndex += 1;
    batters[incoming] = batters[incoming] ?? {
      name: incoming,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      isOut: false,
    };
    nextStriker = incoming;
  }

  if (shouldRotateStrike(delivery)) {
    [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
  }

  const overEnded = legal && totalLegalBalls > 0 && totalLegalBalls % 6 === 0;
  if (overEnded) {
    [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
  }

  let isComplete = false;
  let endReason: InningsState["endReason"] = null;

  if (target !== null && totalRuns >= target) {
    isComplete = true;
    endReason = "target_chased";
  } else if (totalWickets >= maxWickets) {
    isComplete = true;
    endReason = "all_out";
  } else if (totalLegalBalls >= oversLimit * 6) {
    isComplete = true;
    endReason = "overs_completed";
  }

  const nextState: InningsState = {
    ...state,
    runs: totalRuns,
    wickets: totalWickets,
    legalBalls: totalLegalBalls,
    overs: formatOvers(totalLegalBalls),
    runRate: computeRunRate(totalRuns, totalLegalBalls),
    extras: totalExtras,
    striker: nextStriker,
    nonStriker: nextNonStriker,
    nextBatterIndex,
    isComplete,
    endReason,
    batters,
  };

  return {
    nextState,
    over,
    ballInOver,
    strikerAtBall,
    nonStrikerAtBall,
  };
}

export function computeScorecard(
  deliveries: DeliveryInput[],
  config: ScoringConfig
): MatchScorecard {
  const maxWickets = config.maxWickets ?? Math.min(10, config.teamAPlayers.length - 1);

  let innings1 = createInitialInnings(
    1,
    config.teamA,
    config.teamB,
    config.teamAPlayers
  );
  let innings2: InningsState | null = null;
  let target: number | null = null;

  for (const d of deliveries) {
    if (d.innings === 1) {
      const res = applyDelivery(
        innings1,
        d,
        config.teamAPlayers,
        config.oversLimit,
        maxWickets,
        null
      );
      innings1 = res.nextState;
      if (innings1.isComplete) {
        target = innings1.runs + 1;
      }
    } else {
      if (!innings2) {
        target = innings1.runs + 1;
        innings2 = createInitialInnings(
          2,
          config.teamB,
          config.teamA,
          config.teamBPlayers
        );
      }
      const res = applyDelivery(
        innings2,
        d,
        config.teamBPlayers,
        config.oversLimit,
        maxWickets,
        target
      );
      innings2 = res.nextState;
    }
  }

  const isMatchComplete = Boolean(innings2?.isComplete);
  let winner: string | null = null;
  if (isMatchComplete && innings2) {
    if (innings2.runs >= (target ?? innings1.runs + 1)) {
      winner = config.teamB;
    } else if (innings2.runs === innings1.runs) {
      winner = "Tie";
    } else {
      winner = config.teamA;
    }
  }

  return {
    currentInnings: innings2 ? 2 : 1,
    innings1,
    innings2,
    target,
    isMatchComplete,
    winner,
  };
}
