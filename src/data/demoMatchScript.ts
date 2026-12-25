import {
  applyDelivery,
  computeScorecard,
  type DeliveryInput,
  type ScoringConfig,
} from "../domain/scoring.js";

export const DEMO_MATCH_ID = "demo";

export const DEMO_MATCH_CONFIG: ScoringConfig & {
  id: string;
  title: string;
} = {
  id: DEMO_MATCH_ID,
  title: "Mumbai Mavericks vs Bengaluru Blazers (Demo T2)",
  teamA: "Mumbai Mavericks",
  teamB: "Bengaluru Blazers",
  oversLimit: 2,
  maxWickets: 10,
  teamAPlayers: [
    "Aarav Mehta",
    "Rohan Kulkarni",
    "Vikram Nair",
    "Kabir Deshmukh",
    "Siddharth Rao",
    "Ishaan Verma",
    "Pranav Joshi",
    "Devansh Shah",
    "Nikhil Iyer",
    "Arjun Menon",
    "Karan Kapoor",
  ],
  teamBPlayers: [
    "Vivaan Shetty",
    "Aditya Gowda",
    "Raghav Hegde",
    "Tanmay Bhat",
    "Yashwant Pai",
    "Harshil Kamath",
    "Surya Prakash",
    "Manish Acharya",
    "Chetan Nayak",
    "Deepak Shenoy",
    "Varun Alva",
  ],
};

const RAW_DELIVERIES: DeliveryInput[] = [
  // --- INNINGS 1 (Mumbai Mavericks batting, 2 overs) ---
  // Over 1 (Bowler: Deepak Shenoy)
  { innings: 1, runs: 1, extras: 0, extraType: null, isWicket: false, bowler: "Deepak Shenoy" },
  { innings: 1, runs: 4, extras: 0, extraType: null, isWicket: false, bowler: "Deepak Shenoy" },
  { innings: 1, runs: 0, extras: 1, extraType: "wide", isWicket: false, bowler: "Deepak Shenoy" },
  { innings: 1, runs: 0, extras: 0, extraType: null, isWicket: true, wicketType: "bowled", bowler: "Deepak Shenoy" },
  { innings: 1, runs: 2, extras: 0, extraType: null, isWicket: false, bowler: "Deepak Shenoy" },
  { innings: 1, runs: 0, extras: 1, extraType: "leg_bye", isWicket: false, bowler: "Deepak Shenoy" },
  { innings: 1, runs: 6, extras: 0, extraType: null, isWicket: false, bowler: "Deepak Shenoy" },
  // Over 2 (Bowler: Varun Alva)
  { innings: 1, runs: 4, extras: 1, extraType: "no_ball", isWicket: false, bowler: "Varun Alva" },
  { innings: 1, runs: 1, extras: 0, extraType: null, isWicket: false, bowler: "Varun Alva" },
  { innings: 1, runs: 0, extras: 2, extraType: "bye", isWicket: false, bowler: "Varun Alva" },
  { innings: 1, runs: 0, extras: 0, extraType: null, isWicket: true, wicketType: "caught", bowler: "Varun Alva" },
  { innings: 1, runs: 3, extras: 0, extraType: null, isWicket: false, bowler: "Varun Alva" },
  { innings: 1, runs: 1, extras: 0, extraType: null, isWicket: false, bowler: "Varun Alva" },
  { innings: 1, runs: 4, extras: 0, extraType: null, isWicket: false, bowler: "Varun Alva" },

  // --- INNINGS 2 (Bengaluru Blazers chasing, 2 overs) ---
  // Over 1 (Bowler: Karan Kapoor)
  { innings: 2, runs: 6, extras: 0, extraType: null, isWicket: false, bowler: "Karan Kapoor" },
  { innings: 2, runs: 1, extras: 0, extraType: null, isWicket: false, bowler: "Karan Kapoor" },
  { innings: 2, runs: 0, extras: 2, extraType: "wide", isWicket: false, bowler: "Karan Kapoor" },
  { innings: 2, runs: 4, extras: 0, extraType: null, isWicket: false, bowler: "Karan Kapoor" },
  { innings: 2, runs: 0, extras: 0, extraType: null, isWicket: true, wicketType: "lbw", bowler: "Karan Kapoor" },
  { innings: 2, runs: 2, extras: 0, extraType: null, isWicket: false, bowler: "Karan Kapoor" },
  { innings: 2, runs: 1, extras: 0, extraType: null, isWicket: false, bowler: "Karan Kapoor" },
  // Over 2 (Bowler: Arjun Menon)
  { innings: 2, runs: 4, extras: 0, extraType: null, isWicket: false, bowler: "Arjun Menon" },
  { innings: 2, runs: 0, extras: 1, extraType: "leg_bye", isWicket: false, bowler: "Arjun Menon" },
  { innings: 2, runs: 6, extras: 0, extraType: null, isWicket: false, bowler: "Arjun Menon" },
  { innings: 2, runs: 2, extras: 0, extraType: null, isWicket: false, bowler: "Arjun Menon" },
  { innings: 2, runs: 4, extras: 0, extraType: null, isWicket: false, bowler: "Arjun Menon" },
];

export interface ScriptedBall extends DeliveryInput {
  over: number;
  ballInOver: number;
  striker: string;
  nonStriker: string;
}

export function buildDemoScript(): ScriptedBall[] {
  const result: ScriptedBall[] = [];
  const scorecard = computeScorecard([], DEMO_MATCH_CONFIG);
  let state1 = scorecard.innings1;
  let state2: typeof state1 | null = null;
  let target: number | null = null;

  for (const d of RAW_DELIVERIES) {
    if (d.innings === 1) {
      const step = applyDelivery(
        state1,
        d,
        DEMO_MATCH_CONFIG.teamAPlayers,
        DEMO_MATCH_CONFIG.oversLimit,
        DEMO_MATCH_CONFIG.maxWickets ?? 10,
        null
      );
      state1 = step.nextState;
      if (state1.isComplete) {
        target = state1.runs + 1;
      }
      result.push({
        ...d,
        over: step.over,
        ballInOver: step.ballInOver,
        striker: step.strikerAtBall,
        nonStriker: step.nonStrikerAtBall,
      });
    } else {
      if (!state2) {
        const init2 = computeScorecard(
          RAW_DELIVERIES.filter((x) => x.innings === 1),
          DEMO_MATCH_CONFIG
        );
        target = init2.innings1.runs + 1;
        state2 = {
          innings: 2,
          battingTeam: DEMO_MATCH_CONFIG.teamB,
          bowlingTeam: DEMO_MATCH_CONFIG.teamA,
          runs: 0,
          wickets: 0,
          legalBalls: 0,
          overs: "0.0",
          runRate: 0,
          extras: 0,
          striker: DEMO_MATCH_CONFIG.teamBPlayers[0],
          nonStriker: DEMO_MATCH_CONFIG.teamBPlayers[1],
          nextBatterIndex: 2,
          isComplete: false,
          endReason: null,
          batters: {},
        };
      }
      const step = applyDelivery(
        state2,
        d,
        DEMO_MATCH_CONFIG.teamBPlayers,
        DEMO_MATCH_CONFIG.oversLimit,
        DEMO_MATCH_CONFIG.maxWickets ?? 10,
        target
      );
      state2 = step.nextState;
      result.push({
        ...d,
        over: step.over,
        ballInOver: step.ballInOver,
        striker: step.strikerAtBall,
        nonStriker: step.nonStrikerAtBall,
      });
      if (state2.isComplete) {
        break;
      }
    }
  }

  return result;
}

export const DEMO_SCRIPT: ScriptedBall[] = buildDemoScript();
