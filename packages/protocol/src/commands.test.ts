import { describe, expect, it } from "vitest";
import {
  CommandResult,
  FaultCode,
  PROTOCOL_VERSION,
  ProtocolError,
  calibrationCommands,
  decodeCommand,
  decodeCommandReply,
  decodeFaultReport,
  decodeFrame,
  encodeCommand,
  encodeCommandReply,
  encodeEmergencyStop,
  encodeFaultReport,
  faultName,
  type CanFrame,
  type Command,
  type CommandReply,
  type LegCalibration,
} from "./index.ts";

function hex(frame: CanFrame): string {
  return [...frame.data].map((b) => b.toString(16).padStart(2, "0").toUpperCase()).join(" ");
}

describe("emergency stop frame", () => {
  it("has the lowest ID on the bus and no data, as in the protocol spec", () => {
    const frame = encodeEmergencyStop();
    expect(frame.id).toBe(0x000);
    expect(frame.data.length).toBe(0);
  });

  it("is an emergency stop whatever its data, so a stop always gets through", () => {
    expect(decodeFrame({ id: 0x000, data: new Uint8Array(0) })).toEqual({ kind: "emergencyStop" });
    expect(decodeFrame({ id: 0x000, data: Uint8Array.of(1, 2, 3) })).toEqual({ kind: "emergencyStop" });
  });
});

describe("fault report frame", () => {
  it("matches the example in the protocol spec: leg 2, femur limit switch", () => {
    const frame = encodeFaultReport({ leg: 2, fault: FaultCode.LimitSwitch, joint: "femur" });
    expect(frame.id).toBe(0x00a);
    expect(hex(frame)).toBe("02 01");
  });

  it("round-trips every fault, with and without a joint", () => {
    for (const fault of Object.values(FaultCode)) {
      for (const joint of ["coxa", "femur", "tibia", undefined] as const) {
        const report = { leg: 5 as const, fault, joint };
        expect(decodeFaultReport(encodeFaultReport(report))).toEqual(report);
      }
    }
  });

  it("marks a fault with no joint with 0xFF", () => {
    expect(hex(encodeFaultReport({ leg: 1, fault: FaultCode.EmergencyStop, joint: undefined }))).toBe("01 FF");
  });

  it("names each fault", () => {
    expect(faultName(FaultCode.OverTemperature)).toBe("OverTemperature");
    expect(() => faultName(99 as FaultCode)).toThrow(RangeError);
  });

  it("rejects unknown faults, unknown joints and wrong lengths", () => {
    expect(() => decodeFaultReport({ id: 0x009, data: Uint8Array.of(0, 0xff) })).toThrow(ProtocolError);
    expect(() => decodeFaultReport({ id: 0x009, data: Uint8Array.of(9, 0xff) })).toThrow(ProtocolError);
    expect(() => decodeFaultReport({ id: 0x009, data: Uint8Array.of(2, 3) })).toThrow(ProtocolError);
    expect(() => decodeFaultReport({ id: 0x009, data: Uint8Array.of(2) })).toThrow(ProtocolError);
  });
});

describe("command frames", () => {
  const commands: Command[] = [
    { command: "resume" },
    { command: "identify" },
    { command: "setLegPosition", newLeg: 4, chipId: "a1b2c3d4e5f6" },
    { command: "jointCalibration", joint: "tibia", servoId: 3, direction: -1, offset: -12.34, scale: 1.0125 },
    { command: "jointRange", joint: "femur", min: -60, max: 90.5 },
  ];

  it("round-trips every command, to a leg or to every leg", () => {
    for (const command of commands) {
      for (const to of [0, 1, 6] as const) {
        expect(decodeCommand(encodeCommand(to, command))).toEqual({ to, command });
      }
    }
  });

  it("matches the examples in the protocol spec", () => {
    const resume = encodeCommand(1, { command: "resume" });
    expect(resume.id).toBe(0x021);
    expect(hex(resume)).toBe("01");
    const calibration = encodeCommand(1, {
      command: "jointCalibration",
      joint: "femur",
      servoId: 2,
      direction: -1,
      offset: 1.5,
      scale: 1,
    });
    expect(hex(calibration)).toBe("03 01 02 FF 96 00 10 27");
    const range = encodeCommand(1, { command: "jointRange", joint: "femur", min: -60, max: 90 });
    expect(hex(range)).toBe("04 01 90 E8 28 23");
    const move = encodeCommand(0, { command: "setLegPosition", newLeg: 3, chipId: "514d00000001" });
    expect(move.id).toBe(0x020);
    expect(hex(move)).toBe("02 03 51 4D 00 00 00 01");
  });

  it("refuses values the frame can't carry", () => {
    const cal = commands[3] as Extract<Command, { command: "jointCalibration" }>;
    expect(() => encodeCommand(1, { ...cal, scale: 0 })).toThrow(RangeError);
    expect(() => encodeCommand(1, { ...cal, scale: 7 })).toThrow(RangeError);
    expect(() => encodeCommand(1, { ...cal, servoId: 256 })).toThrow(RangeError);
    expect(() => encodeCommand(1, { ...cal, direction: 0 as never })).toThrow(RangeError);
    expect(() => encodeCommand(1, { command: "setLegPosition", newLeg: 4, chipId: "xyz" })).toThrow(RangeError);
    expect(() => encodeCommand(7 as never, { command: "resume" })).toThrow(RangeError);
  });

  it("rejects unknown commands, wrong lengths and reserved values", () => {
    expect(() => decodeCommand({ id: 0x021, data: Uint8Array.of(0x7f) })).toThrow(ProtocolError);
    expect(() => decodeCommand({ id: 0x021, data: Uint8Array.of(0x01, 0) })).toThrow(ProtocolError);
    expect(() => decodeCommand({ id: 0x021, data: new Uint8Array(0) })).toThrow(ProtocolError);
    const cal = Uint8Array.from(encodeCommand(1, commands[3]!).data);
    cal[3] = 0; // direction 0
    expect(() => decodeCommand({ id: 0x021, data: cal })).toThrow(ProtocolError);
    const scale = Uint8Array.from(encodeCommand(1, commands[3]!).data);
    scale[6] = 0;
    scale[7] = 0; // scale 0
    expect(() => decodeCommand({ id: 0x021, data: scale })).toThrow(ProtocolError);
    const move = Uint8Array.from(encodeCommand(0, commands[2]!).data);
    move[1] = 7; // leg position 7
    expect(() => decodeCommand({ id: 0x020, data: move })).toThrow(ProtocolError);
  });

  it("turns a joint calibration into one calibration and one range command per joint", () => {
    const calibration: LegCalibration = {
      coxa: { servoId: 1, direction: 1, offset: 0, scale: 1, min: -60, max: 60 },
      femur: { servoId: 2, direction: -1, offset: 2.5, scale: 1, min: -60, max: 90 },
      tibia: { servoId: 3, direction: 1, offset: -1, scale: 0.98, min: 0, max: 150 },
    };
    expect(calibrationCommands(calibration)).toEqual([
      { command: "jointCalibration", joint: "coxa", servoId: 1, direction: 1, offset: 0, scale: 1 },
      { command: "jointRange", joint: "coxa", min: -60, max: 60 },
      { command: "jointCalibration", joint: "femur", servoId: 2, direction: -1, offset: 2.5, scale: 1 },
      { command: "jointRange", joint: "femur", min: -60, max: 90 },
      { command: "jointCalibration", joint: "tibia", servoId: 3, direction: 1, offset: -1, scale: 0.98 },
      { command: "jointRange", joint: "tibia", min: 0, max: 150 },
    ]);
  });
});

describe("command reply frames", () => {
  it("round-trips results and identities", () => {
    const replies: CommandReply[] = [
      { leg: 2, reply: "result", command: "resume", result: CommandResult.Ok },
      { leg: 2, reply: "result", command: "jointRange", result: CommandResult.BadValue },
      { leg: 6, reply: "result", command: "setLegPosition", result: CommandResult.WrongState },
      { leg: 3, reply: "identity", chipId: "a1b2c3d4e5f6", protocolVersion: PROTOCOL_VERSION },
    ];
    for (const reply of replies) expect(decodeCommandReply(encodeCommandReply(reply))).toEqual(reply);
  });

  it("matches the identity example in the protocol spec", () => {
    const frame = encodeCommandReply({ leg: 1, reply: "identity", chipId: "514d00000001", protocolVersion: PROTOCOL_VERSION });
    expect(frame.id).toBe(0x029);
    expect(hex(frame)).toBe("05 51 4D 00 00 00 01 03");
  });

  it("rejects unknown results, unknown commands and wrong lengths", () => {
    expect(() => decodeCommandReply({ id: 0x029, data: Uint8Array.of(0x01, 9) })).toThrow(ProtocolError);
    expect(() => decodeCommandReply({ id: 0x029, data: Uint8Array.of(0x7f, 0) })).toThrow(ProtocolError);
    expect(() => decodeCommandReply({ id: 0x029, data: Uint8Array.of(0x05, 0) })).toThrow(ProtocolError);
    expect(() => decodeCommandReply({ id: 0x029, data: Uint8Array.of(0x01) })).toThrow(ProtocolError);
  });

  it("are decoded by decodeFrame, as are commands and fault reports", () => {
    expect(decodeFrame(encodeCommand(0, { command: "identify" }))).toEqual({ kind: "command", to: 0, command: { command: "identify" } });
    expect(decodeFrame(encodeCommandReply({ leg: 4, reply: "result", command: "resume", result: CommandResult.Ok }))).toEqual({
      kind: "commandReply",
      leg: 4,
      reply: "result",
      command: "resume",
      result: CommandResult.Ok,
    });
    expect(decodeFrame(encodeFaultReport({ leg: 4, fault: FaultCode.Stall, joint: "coxa" }))).toEqual({
      kind: "faultReport",
      leg: 4,
      fault: FaultCode.Stall,
      joint: "coxa",
    });
  });
});
