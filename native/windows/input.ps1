# Jangkau input helper for Windows.
# Reads one command per line on stdin and replays it with SendInput:
#   M x y | D b x y | U b x y | W dx dy | K vk down ext | R | P
# Coordinates are physical screen pixels (the process opts in to per-monitor DPI).
# The C# below is compiled once when the helper starts; all work happens in Run().

$ErrorActionPreference = "Stop"

$source = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class JangkauInput {
  [StructLayout(LayoutKind.Sequential)]
  struct MOUSEINPUT { public int dx; public int dy; public int mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

  [StructLayout(LayoutKind.Sequential)]
  struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

  [StructLayout(LayoutKind.Explicit)]
  struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }

  [StructLayout(LayoutKind.Sequential)]
  struct INPUT { public uint type; public INPUTUNION u; }

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint mapType);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

  const uint INPUT_MOUSE = 0;
  const uint INPUT_KEYBOARD = 1;
  const uint MOUSE_LEFTDOWN = 0x0002, MOUSE_LEFTUP = 0x0004;
  const uint MOUSE_RIGHTDOWN = 0x0008, MOUSE_RIGHTUP = 0x0010;
  const uint MOUSE_MIDDLEDOWN = 0x0020, MOUSE_MIDDLEUP = 0x0040;
  const uint MOUSE_WHEEL = 0x0800, MOUSE_HWHEEL = 0x1000;
  const uint KEY_EXTENDED = 0x0001, KEY_UP = 0x0002;

  static readonly HashSet<int> buttons = new HashSet<int>();
  static readonly Dictionary<ushort, bool> keys = new Dictionary<ushort, bool>();
  static int lastX, lastY;

  static void Send(INPUT input) {
    INPUT[] batch = new INPUT[] { input };
    if (SendInput(1, batch, Marshal.SizeOf(typeof(INPUT))) == 0) {
      throw new Exception("SendInput blocked (error " + Marshal.GetLastWin32Error() + ")");
    }
  }

  static void Mouse(uint flags, int data) {
    INPUT input = new INPUT();
    input.type = INPUT_MOUSE;
    input.u.mi.dwFlags = flags;
    input.u.mi.mouseData = data;
    Send(input);
  }

  static void Move(int x, int y) {
    lastX = x;
    lastY = y;
    SetCursorPos(x, y);
  }

  static void Button(int button, bool down, int x, int y) {
    Move(x, y);
    uint flags;
    if (button == 2) flags = down ? MOUSE_RIGHTDOWN : MOUSE_RIGHTUP;
    else if (button == 1) flags = down ? MOUSE_MIDDLEDOWN : MOUSE_MIDDLEUP;
    else flags = down ? MOUSE_LEFTDOWN : MOUSE_LEFTUP;
    if (down) buttons.Add(button); else buttons.Remove(button);
    Mouse(flags, 0);
  }

  static void Key(ushort vk, bool down, bool extended) {
    INPUT input = new INPUT();
    input.type = INPUT_KEYBOARD;
    input.u.ki.wVk = vk;
    input.u.ki.wScan = (ushort)MapVirtualKey(vk, 0);
    uint flags = 0;
    if (extended) flags |= KEY_EXTENDED;
    if (!down) flags |= KEY_UP;
    input.u.ki.dwFlags = flags;
    if (down) keys[vk] = extended; else keys.Remove(vk);
    Send(input);
  }

  static void ReleaseAll() {
    foreach (KeyValuePair<ushort, bool> held in new List<KeyValuePair<ushort, bool>>(keys)) Key(held.Key, false, held.Value);
    foreach (int held in new List<int>(buttons)) Button(held, false, lastX, lastY);
  }

  static int Int(string[] parts, int index) {
    if (index >= parts.Length) throw new Exception("missing value");
    double value = double.Parse(parts[index], System.Globalization.CultureInfo.InvariantCulture);
    if (double.IsNaN(value) || double.IsInfinity(value)) throw new Exception("bad number");
    return (int)Math.Round(Math.Max(-100000, Math.Min(100000, value)));
  }

  static void Handle(string line) {
    string[] parts = line.Trim().Split(' ');
    if (parts.Length == 0 || parts[0].Length == 0) return;
    switch (parts[0]) {
      case "M": Move(Int(parts, 1), Int(parts, 2)); break;
      case "D": Button(Int(parts, 1), true, Int(parts, 2), Int(parts, 3)); break;
      case "U": Button(Int(parts, 1), false, Int(parts, 2), Int(parts, 3)); break;
      case "W": {
        int dx = Int(parts, 1), dy = Int(parts, 2);
        if (dy != 0) Mouse(MOUSE_WHEEL, dy);
        if (dx != 0) Mouse(MOUSE_HWHEEL, dx);
        break;
      }
      case "K": {
        int vk = Int(parts, 1);
        if (vk <= 0 || vk > 254) throw new Exception("bad key");
        Key((ushort)vk, Int(parts, 2) == 1, parts.Length > 3 && Int(parts, 3) == 1);
        break;
      }
      case "R": ReleaseAll(); break;
      case "P": Console.Out.WriteLine("PONG"); Console.Out.Flush(); break;
      default: throw new Exception("unknown command");
    }
  }

  public static void Run() {
    try {
      if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware();
    } catch (EntryPointNotFoundException) {
      SetProcessDPIAware();
    }
    Console.Out.WriteLine("READY");
    Console.Out.Flush();
    string line;
    while ((line = Console.In.ReadLine()) != null) {
      try {
        Handle(line);
      } catch (Exception error) {
        Console.Out.WriteLine("ERR " + error.Message.Replace("\r", " ").Replace("\n", " "));
        Console.Out.Flush();
      }
    }
    try { ReleaseAll(); } catch (Exception) {}
  }
}
'@

Add-Type -TypeDefinition $source -Language CSharp
[JangkauInput]::Run()
