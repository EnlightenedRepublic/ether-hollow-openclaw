// Reads the key from a pipe, or asks for it in the terminal without showing it.
export async function askKey(input: NodeJS.ReadStream = process.stdin, output: NodeJS.WriteStream = process.stderr): Promise<string> {
  if (!input.isTTY) {
    let s = "";
    for await (const c of input) {
      s += String(c);
      if (s.length > 4000) break;
    }
    return s.trim();
  }
  output.write("Paste the connection key and press Enter (it stays hidden): ");
  input.setRawMode(true);
  input.resume();
  input.setEncoding("utf8");
  return new Promise((done, stop) => {
    let s = "";
    const end = (f: () => void) => {
      input.setRawMode(false);
      input.pause();
      input.off("data", on);
      output.write("\n");
      f();
    };
    const on = (d: string) => {
      // some terminals wrap a paste in markers
      for (const c of d.replace(/\u001b\[20[01]~/g, "")) {
        if (c === "\r" || c === "\n") return end(() => done(s.trim()));
        if (c === "\u0003") return end(() => stop(new Error("Stopped.")));
        if (c === "\u007f" || c === "\b") s = s.slice(0, -1);
        else if (s.length < 4000) s += c;
      }
    };
    input.on("data", on);
  });
}
