// Replays recorded input through the scripts of Kye for Unity and writes a check number of the whole state after every step.
// Usage: parity KYE_UNITY_FOLDER EXTRA_LEVELS.TXT INPUTS.BIN HASHES.BIN SCALE [RUN]     (with RUN: prints the states of that run)
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.RegularExpressions;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.Controls;

static class Private
{
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_goForward")] public static extern ref GoForward Go(Item i);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_auto")] public static extern ref Auto AutoOf(Item i);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_timer")] public static extern ref Timer TimerOf(Item i);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_lastMovement")] public static extern ref float Last(GoForward g);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_nextMove")] public static extern ref float Next(Enemy e);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_wandering")] public static extern ref bool Wandering(Enemy e);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_hadRightTouch")] public static extern ref bool Touch(Enemy e);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_nextRotate")] public static extern ref float NextRotate(Auto a);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_spawnDelay")] public static extern ref int SpawnDelay(Auto a);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_spawnAttempt")] public static extern ref int SpawnAttempt(Auto a);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_nextChange")] public static extern ref float NextChange(Blackhole b);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_spriteRenderer")] public static extern ref SpriteRenderer Renderer(Blackhole b);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_goTime")] public static extern ref float GoTime(Timer t);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "remainingMoves")] public static extern ref int Moves(Sploder s);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_lives")] public static extern ref int Lives(GameController g);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_diamonds")] public static extern ref int Diamonds(GameController g);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_nextMoveTime")] public static extern ref float NextMove(GameController g);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_autoFollowGhost")] public static extern ref GameObject Ghost(GameController g);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_lastAutoMove")] public static extern ref float LastAuto(GameController g);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_autoFollowMouse")] public static extern ref bool Follow(GameController g);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_applyInitialDelay")] public static extern ref bool Initial(GameController g);
    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_lastRawInput")] public static extern ref Vector2Int Raw(GameController g);
}

static class Program
{
    static uint hash;
    static StringBuilder print;
    static void Put(int v)
    {
        for (int i = 0; i < 32; i += 8) hash = (hash ^ (uint)(v >> i & 255)) * 16777619;
        print?.Append(v).Append(' ');
    }
    static void Put(float v)
    {
        int bits = BitConverter.SingleToInt32Bits(v);
        for (int i = 0; i < 32; i += 8) hash = (hash ^ (uint)(bits >> i & 255)) * 16777619;
        print?.Append(v.ToString("R")).Append(' ');
    }

    static string assets;
    static float scale;
    static readonly Dictionary<string, string> Guids = new();
    static readonly Dictionary<string, GameObject> Prefabs = new();
    static readonly Dictionary<string, int> KindIds = new();

    static string Field(string body, string name) => Regex.Match(body, $@"^  {name}: (.*)$", RegexOptions.Multiline) is { Success: true } m ? m.Groups[1].Value.Trim() : null;

    static GameObject Prefab(string path)
    {
        if (Prefabs.TryGetValue(path, out var g)) return g;
        Prefabs[path] = g = new GameObject { name = Path.GetFileNameWithoutExtension(path) };
        var text = Regex.Replace(File.ReadAllText(path).Replace("\r", ""), @",\n\s+type:", ", type:");
        var blocks = Regex.Matches(text, @"^--- !u!(\d+) &(-?\d+).*\n((?:(?!---).*\n?)*)", RegexOptions.Multiline)
            .ToDictionary(m => m.Groups[2].Value, m => (type: m.Groups[1].Value, body: m.Groups[3].Value));
        var item = blocks.Values.FirstOrDefault(b => b.type == "114" && Script(b.body) == "Item.cs").body;
        if (item == null) return g;
        var owner = Regex.Match(item, @"m_GameObject: \{fileID: (-?\d+)").Groups[1].Value;
        foreach (Match m in Regex.Matches(blocks[owner].body, @"component: \{fileID: (-?\d+)\}"))
        {
            var (type, body) = blocks[m.Groups[1].Value];
            if (type == "4") g.transform.rotation = Quaternion.Euler(0, 0, float.Parse(Regex.Match(body, @"m_LocalEulerAnglesHint: .*z: ([-\d.]+)").Groups[1].Value));
            if (type == "212") g.Add(typeof(SpriteRenderer));
            if (type != "114") continue;
            var t = typeof(Program).Assembly.GetType(Path.GetFileNameWithoutExtension(Script(body)));
            if (t == null || t == typeof(RotateEvery)) continue;
            var c = g.Add(t);
            foreach (var f in t.GetFields(BindingFlags.Instance | BindingFlags.Public).Where(f => f.DeclaringType == t))
            {
                var v = Field(body, f.Name);
                if (f.FieldType == typeof(Sprite[]))
                    f.SetValue(c, Enumerable.Range(0, 8).Select(i => new Sprite { name = i.ToString() }).ToArray());
                if (v == null) continue;
                if (f.FieldType == typeof(bool)) f.SetValue(c, v == "1");
                if (f.FieldType == typeof(int)) f.SetValue(c, int.Parse(v));
                if (f.FieldType == typeof(float)) f.SetValue(c, (float)Math.Round(double.Parse(v) * scale, 6));
                if (f.FieldType == typeof(Vector2)) { var n = Regex.Matches(v, @"-?[\d.]+(?=[,}])"); f.SetValue(c, new Vector2(float.Parse(n[0].Value), float.Parse(n[1].Value))); }
                if (f.FieldType == typeof(GameObject) && Regex.Match(v, @"guid: (\w+)") is { Success: true } r) f.SetValue(c, Prefab(Guids[r.Groups[1].Value]));
            }
        }
        return g;
    }
    static string Script(string body) => Regex.Match(body, @"m_Script: \{.*guid: (\w+)") is { Success: true } m && Guids.TryGetValue(m.Groups[1].Value, out var p) ? Path.GetFileName(p) : "";

    static int Kind(Item i)
    {
        var n = i.gameObject.name;
        if (KindIds.TryGetValue(n, out var id)) return id;
        uint h = 2166136261;
        foreach (var c in n.Replace("(Clone)", "").ToLowerInvariant().Replace("blockround", "blockrocky")) h = (h ^ c) * 16777619;
        return KindIds[n] = (int)h;
    }

    static readonly List<Item> all = new(), thinking = new();

    static uint State(GameController g)
    {
        hash = 2166136261;
        int state = g.LevelComplete.activeSelf ? 1 : g.LevelFailed.activeSelf ? 2 : 0;
        Put(state); Put(Private.Lives(g)); Put(Private.Diamonds(g)); Put(g._canStartMoving ? 1 : 0);
        Put(g.Kye.x); Put(g.Kye.y); Put(Private.NextMove(g)); Put(Private.Follow(g) ? 1 : 0); Put(Private.LastAuto(g));
        Put(Private.Initial(g) ? 1 : 0); Put(Private.Raw(g).x); Put(Private.Raw(g).y);
        var ghost = Private.Ghost(g);
        Put(ghost != null ? (int)ghost.transform.position.x * 100 + (int)ghost.transform.position.y : -1);
        Put((int)UnityEngine.Random.State);
        print?.Append("\n grid ");
        for (int x = 0; x < 30; x++) for (int y = 0; y < 20; y++)
        {
            var i = g.Items[x, y];
            if (i != null) { Put(x * 20 + y); Put(Kind(i)); }
        }
        g.ItemContainer.GetComponentsInChildren(all);
        // Only the order of the items that do something matters.
        foreach (var i in all.Where(Works).OrderBy(i => i.Thinker))
        {
            print?.Append("\n " + i.gameObject.name + " ");
            Put(Kind(i)); Put((int)i.transform.position.x); Put((int)i.transform.position.y); Put(i.x); Put(i.y); Put(i.Thinker);
            Put((int)i.Direction.x); Put((int)i.Direction.y);
            Put(((int)MathF.Round(i.transform.rotation.z) % 360 + 360) % 360);
            Put(i.IsStuckToSticker ? 1 : 0); Put(i.IsPushable ? 1 : 0);
            if (Private.Go(i) is { } f) Put(Private.Last(f));
            if (i._enemy is { } e) { Put(Private.Next(e)); Put(Private.Wandering(e) ? 1 : 0); Put(Private.Touch(e) ? 1 : 0); }
            if (Private.AutoOf(i) is { } a) { Put(Private.NextRotate(a)); Put(Private.SpawnDelay(a)); Put(Private.SpawnAttempt(a)); }
            if (i._blackhole is { } b) { Put(Private.NextChange(b)); Put(b._munches); Put(Private.Renderer(b).sprite is { } s ? int.Parse(s.name) : 0); }
            if (Private.TimerOf(i) is { } t) Put(Private.GoTime(t));
            if (i._sploder is { } p) { Put(Private.Moves(p)); Put(p.SplodeTime); Put(p.HasSploded ? 1 : 0); }
        }
        print?.Append("\n events ");
        foreach (var (type, x, y) in World.Events) { Put(type); Put(x); Put(y); }
        World.Events.Clear();
        return hash;
    }
    static bool Works(Item i) => i.IsStickable || Private.Go(i) is not null || i._enemy is not null || Private.AutoOf(i) is not null || i._blackhole is not null || Private.TimerOf(i) is not null || i._sploder is not null;

    static void Button(ButtonControl b, bool held, bool pressed)
    {
        b.wasReleasedThisFrame = b.isPressed && !held;
        b.isPressed = held;
        b.wasPressedThisFrame = pressed;
    }

    static void Main(string[] args)
    {
        System.Globalization.CultureInfo.DefaultThreadCurrentCulture = System.Globalization.CultureInfo.CurrentCulture = System.Globalization.CultureInfo.InvariantCulture;
        assets = Path.Combine(args[0], "Assets");
        scale = float.Parse(args[4]);
        foreach (var dir in new[] { "Scripts", "Prefabs" })
            foreach (var m in Directory.GetFiles(Path.Combine(assets, dir), "*.meta", SearchOption.AllDirectories))
                Guids[Regex.Match(File.ReadAllText(m), @"guid: (\w+)").Groups[1].Value] = m[..^5];

        // The game's controller, with stand-ins for its menus and the item prefabs that the scene gives it.
        var scene = File.ReadAllText(Path.Combine(assets, "Scenes/Game.unity"));
        var fields = Regex.Match(scene, @"(?:^  .*\n)*^  ItemKye: .*\n(?:^  .*\n)*", RegexOptions.Multiline).Value;
        var go = new GameObject();
        var g = (GameController)go.Add(typeof(GameController));
        foreach (var f in typeof(GameController).GetFields(BindingFlags.Instance | BindingFlags.Public).Where(f => f.DeclaringType == typeof(GameController)))
        {
            var guid = Regex.Match(Field(fields, f.Name) ?? "", @"guid: (\w+)");
            if (f.FieldType == typeof(GameObject))
                f.SetValue(g, guid.Success && Guids.TryGetValue(guid.Groups[1].Value, out var p) && p.EndsWith(".prefab") ? Prefab(p) : new GameObject { activeSelf = false, Lenient = true });
            else if (typeof(Component).IsAssignableFrom(f.FieldType) && f.FieldType != typeof(Item))
            {
                var part = new GameObject { Lenient = true };
                f.SetValue(g, f.FieldType == typeof(Transform) ? part.transform : part.Add(f.FieldType));
            }
        }
        if (g.ItemKye.GetComponent<Item>() == null || g.KyeGhost.name != "kyeGhost" || g.SplodeEffect.name != "SplodeEffect") throw new Exception("prefabs not found");
        var input = g.inputManager;
        foreach (var name in new[] { "IncludeWSAD", "IncludeNumericDiagonal" })
            typeof(InputManager).GetField(name).SetValue(input, Regex.Match(scene, $@"^  {name}: (\d)", RegexOptions.Multiline).Groups[1].Value == "1");
        Methods.Call(g, "Awake");

        var tick = typeof(GameController).GetMethod("Update", BindingFlags.Instance | BindingFlags.NonPublic).CreateDelegate<Action>(g);
        var read = typeof(InputManager).GetMethod("Update", BindingFlags.Instance | BindingFlags.NonPublic).CreateDelegate<Action>(input);

        var levels = Regex.Split(File.ReadAllText(args[1]), @"^=.*\n", RegexOptions.Multiline).Skip(1).ToArray();
        int only = args.Length > 5 ? int.Parse(args[5]) : -1;
        using var r = new BinaryReader(new BufferedStream(File.OpenRead(args[2]), 1 << 20));
        using var w = new BinaryWriter(new BufferedStream(only < 0 ? File.Create(args[3]) : Stream.Null, 1 << 20));
        var k = Keyboard.current;
        var keys = new[] { k.upArrowKey, k.downArrowKey, k.leftArrowKey, k.rightArrowKey };
        int runs = r.ReadInt32();
        long steps = 0;
        for (int run = 0; run < runs; run++)
        {
            int level = r.ReadInt32(), count = r.ReadInt32();
            uint seed = r.ReadUInt32();
            double now = r.ReadDouble();
            if (only >= 0 && run != only) { r.BaseStream.Seek(count * 6L, SeekOrigin.Current); continue; }
            UnityEngine.Random.State = seed;
            AppController.Instance.settings.GodMode = seed % 5 == 1;
            AppController.Instance.settings.UnlimitedLives = seed % 5 == 2 || seed % 10 == 1;
            Time.time = (float)now;
            Private.LastAuto(g) = 0; Private.NextMove(g) = 0; Private.Raw(g) = Vector2Int.zero; Private.Initial(g) = false; Private.Follow(g) = false;
            foreach (var b in keys) Button(b, false, false);
            read();
            read();
            World.Events.Clear();
            if (level < Levels.Count) g.LoadLevelWithNoR(Levels.NameAt(level));
            else g.LoadLevelWithString(levels[level - Levels.Count]);
            World.Flush();
            World.RunStarts();
            if (only >= 0) { print = new(); State(g); Console.WriteLine("start " + print); }
            else w.Write(State(g));
            for (int n = 0; n < count; n++, steps++)
            {
                now += r.ReadUInt16() / 60000.0 * scale;
                Time.time = (float)now;
                byte held = r.ReadByte(), flags = r.ReadByte();
                sbyte px = r.ReadSByte(), py = r.ReadSByte();
                for (int i = 0; i < 4; i++) Button(keys[i], (held >> i & 1) != 0, (held >> i + 4 & 1) != 0);
                Mouse.current.position.Value = new Vector2(px, py);
                Button(Mouse.current.leftButton, (flags & 1) != 0, (flags & 1) != 0);
                Button(Mouse.current.rightButton, (flags & 2) != 0, (flags & 2) != 0);
                read();
                tick();
                World.Flush();
                World.RunStarts();
                if (only >= 0) { print = new(); State(g); Console.WriteLine("step " + (n + 1) + " " + print); }
                else w.Write(State(g));
            }
        }
        Console.Error.WriteLine($"{runs} runs, {steps} steps");
    }
}
