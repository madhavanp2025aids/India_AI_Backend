import type { ApprovedAskQuery, BallRecord } from "../shared.js";
import type { MatchScorecard } from "./scoring.js";

export interface BowlerSummary {
  name: string;
  wickets: number;
  runsConceded: number;
}

export interface InningsFacts {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  extras: number;
  fours: number;
  sixes: number;
  topBatter: { name: string; runs: number; balls: number } | null;
  bestBowler: BowlerSummary | null;
}

export function computeInningsFacts(
  balls: BallRecord[],
  scorecard: MatchScorecard,
  innings: 1 | 2
): InningsFacts | null {
  const state = innings === 2 ? scorecard.innings2 : scorecard.innings1;
  if (!state) return null;

  const inningsBalls = balls.filter((b) => b.innings === innings);
  let fours = 0;
  let sixes = 0;
  const bowlers = new Map<string, BowlerSummary>();

  for (const b of inningsBalls) {
    if ((b.extraType === null || b.extraType === "no_ball") && b.runs === 4) {
      fours += 1;
    }
    if ((b.extraType === null || b.extraType === "no_ball") && b.runs === 6) {
      sixes += 1;
    }
    const bw = bowlers.get(b.bowler) ?? {
      name: b.bowler,
      wickets: 0,
      runsConceded: 0,
    };
    if (b.isWicket) bw.wickets += 1;
    if (b.extraType !== "bye" && b.extraType !== "leg_bye") {
      bw.runsConceded += b.runs + b.extras;
    }
    bowlers.set(b.bowler, bw);
  }

  const batters = Object.values(state.batters).sort(
    (a, b) => b.runs - a.runs || a.balls - b.balls
  );
  const topBatter =
    batters.length > 0
      ? { name: batters[0].name, runs: batters[0].runs, balls: batters[0].balls }
      : null;

  const sortedBowlers = Array.from(bowlers.values()).sort(
    (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded
  );
  const bestBowler = sortedBowlers.length > 0 ? sortedBowlers[0] : null;

  return {
    innings,
    battingTeam: state.battingTeam,
    bowlingTeam: state.bowlingTeam,
    runs: state.runs,
    wickets: state.wickets,
    overs: state.overs,
    runRate: state.runRate,
    extras: state.extras,
    fours,
    sixes,
    topBatter,
    bestBowler,
  };
}

export const POLITE_ASK_REFUSAL =
  "I can only answer questions about the current match's live stats (score, run rate, top scorer, best bowler, fours and sixes, last over, or partnership).";

export function answerApprovedQueryWithProof(
  query: ApprovedAskQuery,
  balls: BallRecord[],
  scorecard: MatchScorecard
): { answer: string; proofSeqs: number[] } {
  if (query === "unsupported" || balls.length === 0) {
    return {
      answer:
        balls.length === 0 && query !== "unsupported"
          ? "No balls have been bowled yet in this match cycle, so there are no live stats to report."
          : POLITE_ASK_REFUSAL,
      proofSeqs: [],
    };
  }

  const currentInnings = scorecard.currentInnings;
  const state =
    currentInnings === 2 && scorecard.innings2
      ? scorecard.innings2
      : scorecard.innings1;
  const facts = computeInningsFacts(balls, scorecard, currentInnings);
  const inningsBalls = balls.filter((b) => b.innings === currentInnings);

  switch (query) {
    case "score":
      return {
        answer: `${state.battingTeam} are ${state.runs}/${state.wickets} in ${state.overs} overs (Innings ${state.innings}).${
          scorecard.target !== null && state.innings === 2
            ? ` Target is ${scorecard.target}.`
            : ""
        }`,
        proofSeqs: inningsBalls.map((b) => b.seq),
      };

    case "run_rate":
      return {
        answer: `The current run rate for ${state.battingTeam} is ${state.runRate.toFixed(2)} runs per over.`,
        proofSeqs: inningsBalls.map((b) => b.seq),
      };

    case "top_scorer": {
      if (!facts?.topBatter) return { answer: POLITE_ASK_REFUSAL, proofSeqs: [] };
      const topName = facts.topBatter.name;
      return {
        answer: `${topName} is the top scorer in Innings ${currentInnings} with ${facts.topBatter.runs} runs off ${facts.topBatter.balls} balls.`,
        proofSeqs: inningsBalls
          .filter((b) => b.striker === topName && b.runs > 0)
          .map((b) => b.seq),
      };
    }

    case "best_bowler": {
      if (!facts?.bestBowler) return { answer: POLITE_ASK_REFUSAL, proofSeqs: [] };
      const bowlerName = facts.bestBowler.name;
      return {
        answer: `${bowlerName} has the best bowling figures in Innings ${currentInnings} with ${facts.bestBowler.wickets} wicket(s) for ${facts.bestBowler.runsConceded} runs.`,
        proofSeqs: inningsBalls
          .filter((b) => b.bowler === bowlerName)
          .map((b) => b.seq),
      };
    }

    case "fours_and_sixes": {
      if (!facts) return { answer: POLITE_ASK_REFUSAL, proofSeqs: [] };
      return {
        answer: `In Innings ${currentInnings}, ${state.battingTeam} have hit ${facts.fours} four(s) and ${facts.sixes} six(es).`,
        proofSeqs: inningsBalls
          .filter(
            (b) =>
              (b.extraType === null || b.extraType === "no_ball") &&
              (b.runs === 4 || b.runs === 6)
          )
          .map((b) => b.seq),
      };
    }

    case "last_over": {
      if (inningsBalls.length === 0) return { answer: POLITE_ASK_REFUSAL, proofSeqs: [] };
      const latestOver = inningsBalls[inningsBalls.length - 1].over;
      const overBalls = inningsBalls.filter((b) => b.over === latestOver);
      const overRuns = overBalls.reduce((sum, b) => sum + b.runs + b.extras, 0);
      const overWickets = overBalls.filter((b) => b.isWicket).length;
      return {
        answer: `Over ${latestOver} of Innings ${currentInnings} produced ${overRuns} run(s) and ${overWickets} wicket(s).`,
        proofSeqs: overBalls.map((b) => b.seq),
      };
    }

    case "partnership": {
      let partnershipRuns = 0;
      let partnershipBalls = 0;
      const seqs: number[] = [];
      for (let i = inningsBalls.length - 1; i >= 0; i--) {
        if (inningsBalls[i].isWicket) break;
        seqs.unshift(inningsBalls[i].seq);
        partnershipRuns += inningsBalls[i].runs + inningsBalls[i].extras;
        if (
          inningsBalls[i].extraType !== "wide" &&
          inningsBalls[i].extraType !== "no_ball"
        ) {
          partnershipBalls += 1;
        }
      }
      return {
        answer: `The current unbroken partnership between ${state.striker} and ${state.nonStriker} is ${partnershipRuns} run(s) off ${partnershipBalls} legal ball(s).`,
        proofSeqs: seqs,
      };
    }
  }
}

export function answerApprovedQuery(
  query: ApprovedAskQuery,
  balls: BallRecord[],
  scorecard: MatchScorecard
): string {
  return answerApprovedQueryWithProof(query, balls, scorecard).answer;
}
