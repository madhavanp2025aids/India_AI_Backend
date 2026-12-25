import { describe, expect, it } from "vitest";
import { DEMO_MATCH_CONFIG, DEMO_SCRIPT } from "../data/demoMatchScript.js";
import {
  applyDelivery,
  computeRunRate,
  computeScorecard,
  formatOvers,
  isLegalDelivery,
  type DeliveryInput,
  type ScoringConfig,
} from "../domain/scoring.js";

const testConfig: ScoringConfig = {
  teamA: "Team Alpha",
  teamB: "Team Beta",
  teamAPlayers: ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10", "A11"],
  teamBPlayers: ["B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8", "B9", "B10", "B11"],
  oversLimit: 2,
  maxWickets: 10,
};

describe("Cricket Scoring Engine", () => {
  it("formats overs as legal balls only and calculates run rate", () => {
    expect(formatOvers(0)).toBe("0.0");
    expect(formatOvers(1)).toBe("0.1");
    expect(formatOvers(5)).toBe("0.5");
    expect(formatOvers(6)).toBe("1.0");
    expect(formatOvers(11)).toBe("1.5");
    expect(formatOvers(12)).toBe("2.0");

    expect(computeRunRate(10, 0)).toBe(0);
    expect(computeRunRate(12, 6)).toBe(12);
    expect(computeRunRate(15, 10)).toBe(9);
  });

  it("numbers innings and overs from 1", () => {
    const initial = computeScorecard([], testConfig);
    expect(initial.currentInnings).toBe(1);
    const step = applyDelivery(
      initial.innings1,
      { innings: 1, runs: 1, extras: 0, extraType: null, isWicket: false, bowler: "B1" },
      testConfig.teamAPlayers,
      testConfig.oversLimit,
      10,
      null
    );
    expect(step.over).toBe(1);
    expect(step.ballInOver).toBe(1);
  });

  it("rotates strike on odd runs and at end of over, not on even runs", () => {
    const deliveries: DeliveryInput[] = [
      { innings: 1, runs: 1, extras: 0, extraType: null, isWicket: false, bowler: "B1" }, // A1 -> A2
      { innings: 1, runs: 4, extras: 0, extraType: null, isWicket: false, bowler: "B1" }, // A2 stays
      { innings: 1, runs: 2, extras: 0, extraType: null, isWicket: false, bowler: "B1" }, // A2 stays
      { innings: 1, runs: 3, extras: 0, extraType: null, isWicket: false, bowler: "B1" }, // A2 -> A1
      { innings: 1, runs: 0, extras: 0, extraType: null, isWicket: false, bowler: "B1" }, // A1 stays
      { innings: 1, runs: 6, extras: 0, extraType: null, isWicket: false, bowler: "B1" }, // A1 stays, then end of over -> A2
    ];

    const sc = computeScorecard(deliveries, testConfig);
    expect(sc.innings1.runs).toBe(16);
    expect(sc.innings1.overs).toBe("1.0");
    expect(sc.innings1.runRate).toBe(16);
    expect(sc.innings1.striker).toBe("A2");
    expect(sc.innings1.nonStriker).toBe("A1");
    expect(sc.innings1.batters["A1"].runs).toBe(7);
    expect(sc.innings1.batters["A1"].sixes).toBe(1);
    expect(sc.innings1.batters["A2"].runs).toBe(9);
    expect(sc.innings1.batters["A2"].fours).toBe(1);
  });

  it("handles wides without incrementing legal balls and rotates strike on odd ran extras", () => {
    expect(isLegalDelivery("wide")).toBe(false);

    const sc1 = computeScorecard(
      [{ innings: 1, runs: 0, extras: 1, extraType: "wide", isWicket: false, bowler: "B1" }],
      testConfig
    );
    expect(sc1.innings1.runs).toBe(1);
    expect(sc1.innings1.extras).toBe(1);
    expect(sc1.innings1.legalBalls).toBe(0);
    expect(sc1.innings1.overs).toBe("0.0");
    expect(sc1.innings1.striker).toBe("A1");
    expect(sc1.innings1.batters["A1"].balls).toBe(0);

    // Wide + 1 run ran (extras=2) -> odd run ran rotates strike
    const sc2 = computeScorecard(
      [{ innings: 1, runs: 0, extras: 2, extraType: "wide", isWicket: false, bowler: "B1" }],
      testConfig
    );
    expect(sc2.innings1.runs).toBe(2);
    expect(sc2.innings1.legalBalls).toBe(0);
    expect(sc2.innings1.striker).toBe("A2");
  });

  it("handles no-balls without incrementing legal balls, credits bat runs, and rotates on odd", () => {
    expect(isLegalDelivery("no_ball")).toBe(false);

    const sc = computeScorecard(
      [{ innings: 1, runs: 4, extras: 1, extraType: "no_ball", isWicket: false, bowler: "B1" }],
      testConfig
    );
    expect(sc.innings1.runs).toBe(5);
    expect(sc.innings1.extras).toBe(1);
    expect(sc.innings1.legalBalls).toBe(0);
    expect(sc.innings1.overs).toBe("0.0");
    expect(sc.innings1.batters["A1"].runs).toBe(4);
    expect(sc.innings1.batters["A1"].fours).toBe(1);
    expect(sc.innings1.batters["A1"].balls).toBe(1);
    expect(sc.innings1.striker).toBe("A1");

    // No-ball + 1 bat run -> strike rotates
    const scOdd = computeScorecard(
      [{ innings: 1, runs: 1, extras: 1, extraType: "no_ball", isWicket: false, bowler: "B1" }],
      testConfig
    );
    expect(scOdd.innings1.striker).toBe("A2");
  });

  it("handles byes and leg byes as legal balls with extras only and strike rotation on odd", () => {
    expect(isLegalDelivery("bye")).toBe(true);
    expect(isLegalDelivery("leg_bye")).toBe(true);

    const sc = computeScorecard(
      [
        { innings: 1, runs: 0, extras: 1, extraType: "bye", isWicket: false, bowler: "B1" }, // A1 -> A2
        { innings: 1, runs: 0, extras: 2, extraType: "leg_bye", isWicket: false, bowler: "B1" }, // A2 stays
      ],
      testConfig
    );
    expect(sc.innings1.runs).toBe(3);
    expect(sc.innings1.extras).toBe(3);
    expect(sc.innings1.legalBalls).toBe(2);
    expect(sc.innings1.overs).toBe("0.2");
    expect(sc.innings1.batters["A1"].runs).toBe(0);
    expect(sc.innings1.batters["A2"].runs).toBe(0);
    expect(sc.innings1.striker).toBe("A2");
  });

  it("handles wickets and all out", () => {
    const smallConfig: ScoringConfig = {
      ...testConfig,
      teamAPlayers: ["A1", "A2", "A3"],
      maxWickets: 2,
    };

    const sc = computeScorecard(
      [
        { innings: 1, runs: 0, extras: 0, extraType: null, isWicket: true, wicketType: "bowled", bowler: "B1" },
        { innings: 1, runs: 0, extras: 0, extraType: null, isWicket: true, wicketType: "caught", bowler: "B1" },
      ],
      smallConfig
    );

    expect(sc.innings1.wickets).toBe(2);
    expect(sc.innings1.isComplete).toBe(true);
    expect(sc.innings1.endReason).toBe("all_out");
    expect(sc.innings1.batters["A1"].isOut).toBe(true);
    expect(sc.innings1.batters["A3"].isOut).toBe(true);
    expect(sc.target).toBe(1);
  });

  it("ends innings on overs completed and ends match when target is chased", () => {
    const oneOverConfig: ScoringConfig = { ...testConfig, oversLimit: 1 };
    const deliveries: DeliveryInput[] = [
      // Innings 1: 1 over = 6 legal balls, total 6 runs -> target 7
      { innings: 1, runs: 1, extras: 0, extraType: null, isWicket: false, bowler: "B1" },
      { innings: 1, runs: 1, extras: 0, extraType: null, isWicket: false, bowler: "B1" },
      { innings: 1, runs: 1, extras: 0, extraType: null, isWicket: false, bowler: "B1" },
      { innings: 1, runs: 1, extras: 0, extraType: null, isWicket: false, bowler: "B1" },
      { innings: 1, runs: 1, extras: 0, extraType: null, isWicket: false, bowler: "B1" },
      { innings: 1, runs: 1, extras: 0, extraType: null, isWicket: false, bowler: "B1" },
      // Innings 2: 6 + 4 = 10 >= 7 -> target_chased
      { innings: 2, runs: 6, extras: 0, extraType: null, isWicket: false, bowler: "A1" },
      { innings: 2, runs: 4, extras: 0, extraType: null, isWicket: false, bowler: "A1" },
    ];

    const sc = computeScorecard(deliveries, oneOverConfig);
    expect(sc.innings1.isComplete).toBe(true);
    expect(sc.innings1.endReason).toBe("overs_completed");
    expect(sc.target).toBe(7);
    expect(sc.currentInnings).toBe(2);
    expect(sc.innings2?.isComplete).toBe(true);
    expect(sc.innings2?.endReason).toBe("target_chased");
    expect(sc.isMatchComplete).toBe(true);
    expect(sc.winner).toBe("Team Beta");
  });

  it("completes the full scripted demo match cleanly", () => {
    const sc = computeScorecard(DEMO_SCRIPT, DEMO_MATCH_CONFIG);
    expect(sc.innings1.isComplete).toBe(true);
    expect(sc.innings2?.isComplete).toBe(true);
    expect(sc.isMatchComplete).toBe(true);
    expect(sc.winner).toBe(DEMO_MATCH_CONFIG.teamB);
  });
});
