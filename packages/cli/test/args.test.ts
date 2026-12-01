import { describe, expect, it } from "vitest";
import { parseArgs, UsageError } from "../src/args";

describe("parseArgs", () => {
  it("defaults to the UI with the browser opening", () => {
    expect(parseArgs([])).toEqual({ cmd: "ui", open: true });
  });

  it("parses UI flags", () => {
    expect(parseArgs(["--no-open", "--port", "4000", "--mode=full"])).toEqual({ cmd: "ui", open: false, port: 4000, mode: "full" });
  });

  it("parses print mode", () => {
    expect(parseArgs(["-p", "fix it", "--mode", "auto-edit"])).toEqual({ cmd: "print", prompt: "fix it", mode: "auto-edit" });
    expect(parseArgs(["--print", "go", "--provider", "openai", "--model", "gpt-5"])).toEqual({
      cmd: "print",
      prompt: "go",
      provider: "openai",
      model: "gpt-5",
    });
  });

  it("rejects bad values and unknown flags", () => {
    expect(() => parseArgs(["--mode", "yolo"])).toThrow(UsageError);
    expect(() => parseArgs(["--provider", "acme", "--model", "x"])).toThrow(UsageError);
    expect(() => parseArgs(["--provider", "openai"])).toThrow(UsageError);
    expect(() => parseArgs(["--port", "99999"])).toThrow(UsageError);
    expect(() => parseArgs(["--wat"])).toThrow(UsageError);
    expect(() => parseArgs(["-p"])).toThrow(UsageError);
    expect(() => parseArgs(["-p", "x", "--no-open"])).toThrow(UsageError);
    expect(() => parseArgs(["fix it"])).toThrow(UsageError);
  });

  it("parses config commands", () => {
    expect(parseArgs(["config"])).toEqual({ cmd: "config", action: "show" });
    expect(parseArgs(["config", "show"])).toEqual({ cmd: "config", action: "show" });
    expect(parseArgs(["config", "set", "mode", "ask"])).toEqual({ cmd: "config", action: "set", key: "mode", value: "ask" });
    expect(parseArgs(["config", "set-key", "openai"])).toEqual({ cmd: "config", action: "set-key", key: "openai" });
  });

  it("never takes a key from argv", () => {
    expect(() => parseArgs(["config", "set-key", "openai", "sk-test"])).toThrow(/stdin/);
    expect(() => parseArgs(["config", "set", "mode"])).toThrow(UsageError);
    expect(() => parseArgs(["config", "nope"])).toThrow(UsageError);
  });

  it("parses the other subcommands", () => {
    expect(parseArgs(["login"])).toEqual({ cmd: "login", open: true });
    expect(parseArgs(["login", "--no-open"])).toEqual({ cmd: "login", open: false });
    expect(parseArgs(["logout"])).toEqual({ cmd: "logout" });
    expect(parseArgs(["mcp"])).toEqual({ cmd: "mcp" });
    expect(parseArgs(["--help"])).toEqual({ cmd: "help" });
    expect(parseArgs(["help"])).toEqual({ cmd: "help" });
    expect(parseArgs(["--version"])).toEqual({ cmd: "version" });
    expect(() => parseArgs(["login", "--mode", "ask"])).toThrow(UsageError);
  });
});

describe("parseArgs errors", () => {
  it("names only the unknown flag, never its value", () => {
    expect(() => parseArgs(["--token=secret"])).toThrow(/^Unknown option --token$/);
  });
});
