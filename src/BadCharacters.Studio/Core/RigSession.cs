using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace BadCharacters.Studio.Core;

/// <summary>
/// Your own model being rigged: which file, where the joint markers are, and how the clips are
/// fitted to it. The mesh and the rigging live in the core (web/src/worker.ts); this holds what
/// the person decided, so it can be undone, saved as a <c>.badrig.json</c> and opened again.
///
/// A rig file never contains the model, only where it is. Change the model in Blender, export it
/// over the old file, and <see cref="Reload"/> puts the same markers on the new version.
/// </summary>
public sealed class RigSession(CoreBridge bridge)
{
    private const string Schema = "badrig/1";
    private readonly Stack<string> _undo = new();
    private readonly Stack<string> _redo = new();
    private string _committed = "";
    private string? _lastKey;
    private DateTime _lastEdit;
    private static readonly TimeSpan MergeWindow = TimeSpan.FromMilliseconds(700);

    /// <summary>Anything changed (model, marker, option, undo…).</summary>
    public event Action? Changed;

    public bool Loaded { get; private set; }
    public bool Loading { get; private set; }
    /// <summary>Why the last load failed; null once something loads.</summary>
    public string? Error { get; private set; }
    public string ModelPath { get; private set; } = "";
    public string Name => Path.GetFileNameWithoutExtension(ModelPath);
    /// <summary>The .badrig.json this was opened from or saved to, if any.</summary>
    public string? FilePath { get; private set; }
    public bool IsDirty { get; private set; }

    public double Height { get; private set; }
    public double SourceHeight { get; private set; }
    /// <summary>Degrees the model is turned so it faces +Z.</summary>
    public int Yaw { get; private set; }
    public int Triangles { get; private set; }
    public int Parts { get; private set; }
    public string[] Warnings { get; private set; } = [];

    public JsonObject Markers { get; private set; } = new();
    public double Stance { get; private set; } = 1;
    public bool Palms { get; private set; } = true;
    public bool PlantFeet { get; private set; } = true;
    /// <summary>Fingers besides the thumb, each with its own bones; 0 = the 25-bone rig.</summary>
    public int Fingers { get; private set; }
    /// <summary>Clips that go into the export; null = all of them.</summary>
    public List<string>? Clips { get; private set; }

    /// <summary>Placing markers (the model stands still, the balls are on it) or previewing clips.</summary>
    public bool Placing { get; private set; } = true;
    public bool Mirror { get; private set; } = true;
    public string Selected { get; private set; } = "hip.L";

    public bool CanUndo => _undo.Count > 0;
    public bool CanRedo => _redo.Count > 0;

    private sealed record Fit(double Stance, bool Palms, bool PlantFeet, int Fingers = 0);
    private static object OptionsOf(Fit f) => new { stance = f.Stance, palms = f.Palms, plantFeet = f.PlantFeet, fingers = f.Fingers };
    private object Options => OptionsOf(new Fit(Stance, Palms, PlantFeet, Fingers));

    // ─────────────────────────────────────────────────────────── loading ──
    /// <summary>A fresh model: the core guesses the markers.</summary>
    public async Task OpenModel(string path)
    {
        await Load(path, height: null, yaw: 0, markers: null, markersHeight: null, new Fit(1, true, true, 0));
        Clips = null;
        FilePath = null;
        ResetHistory();
    }

    /// <summary>A saved rig: the model it points to, with its markers and settings.</summary>
    public async Task OpenRig(string path, bool isAutosave = false)
    {
        var root = JsonNode.Parse(await File.ReadAllTextAsync(path))?.AsObject();
        if (root?["schema"]?.GetValue<string>() != Schema) throw new InvalidDataException("That file is not a BadCharacters rig");
        var model = FindModel(root, path) ?? throw new FileNotFoundException($"The model this rig belongs to is gone: {root["modelPath"]}");
        var options = root["options"] as JsonObject;
        var fit = new Fit(Number(options?["stance"], 1), Bool(options?["palms"], true), Bool(options?["plantFeet"], true), (int)Number(options?["fingers"], 0));
        var clips = (root["clips"] as JsonArray)?.Select(n => n!.GetValue<string>()).ToList();
        var height = Number(root["height"], 0);
        await Load(model, height > 0 ? height : null, (int)Number(root["yaw"], 0), root["markers"]?.DeepClone() as JsonObject, height > 0 ? height : null, fit);
        Clips = clips;
        FilePath = isAutosave ? null : path;
        ResetHistory();
    }

    /// <summary>Read the model file again, keeping the markers: for a new version out of Blender.</summary>
    public async Task Reload()
    {
        // markers are kept where they are relative to the model's height
        await Load(ModelPath, Height, Yaw, Markers, Height);
        Changed?.Invoke();
    }

    public async Task SetHeight(double metres)
    {
        if (metres <= 0 || Loading || Math.Abs(metres - Height) < 1e-6) return;
        await Load(ModelPath, metres, Yaw, Markers, Height);
        ResetHistory(dirty: true); // older marker positions were measured at the old size
    }

    public async Task SetYaw(int degrees)
    {
        if (Loading || degrees == Yaw) return;
        await Load(ModelPath, Height, degrees, null, null);
        ResetHistory(dirty: true);
    }

    private async Task Load(string path, double? height, int yaw, JsonObject? markers, double? markersHeight, Fit? fit = null)
    {
        var f = fit ?? new Fit(Stance, Palms, PlantFeet, Fingers);
        Loading = true;
        Error = null;
        Changed?.Invoke();
        try
        {
            var placing = Placing || !Loaded || path != ModelPath;
            var r = await bridge.RigLoad(path, height, yaw, markers, markersHeight, OptionsOf(f), placing);
            (Stance, Palms, PlantFeet, Fingers) = f;
            ModelPath = path;
            Yaw = yaw;
            Placing = placing;
            Markers = (JsonObject)r["markers"]!.DeepClone();
            Height = r["height"]!.GetValue<double>();
            SourceHeight = r["sourceHeight"]!.GetValue<double>();
            Triangles = (int)r["triangles"]!.GetValue<double>();
            Parts = r["parts"]!.GetValue<int>();
            Warnings = r["warnings"]!.AsArray().Select(n => n!.GetValue<string>()).ToArray();
            Loaded = true;
        }
        finally
        {
            Loading = false;
            Changed?.Invoke();
        }
    }

    public void Fail(string message)
    {
        Error = message;
        Changed?.Invoke();
    }

    private static string? FindModel(JsonObject root, string rigPath)
    {
        // next to the rig file first, so a folder can be moved or shared; then where it used to be
        var dir = Path.GetDirectoryName(Path.GetFullPath(rigPath))!;
        var near = root["model"]?.GetValue<string>() is { Length: > 0 } rel ? Path.GetFullPath(Path.Combine(dir, rel)) : null;
        var abs = root["modelPath"]?.GetValue<string>();
        return new[] { near, abs }.FirstOrDefault(p => p is not null && File.Exists(p));
    }

    // ─────────────────────────────────────────────────────────── editing ──
    public void SetPlacing(bool placing)
    {
        if (!Loaded || Placing == placing) return;
        Placing = placing;
        bridge.RigSet(placing: placing);
        Changed?.Invoke();
    }

    public void SetMirror(bool on)
    {
        Mirror = on;
        bridge.RigSet(mirror: on);
        Changed?.Invoke();
    }

    public void Select(string marker)
    {
        if (Selected == marker) return;
        Selected = marker;
        bridge.RigSet(selected: marker);
        Changed?.Invoke();
    }

    /// <summary>The page says another ball was clicked.</summary>
    public void OnSelected(string marker)
    {
        Selected = marker;
        Changed?.Invoke();
    }

    /// <summary>The page moved markers: live while dragging, <paramref name="done"/> when let go.</summary>
    public void OnMarkers(JsonObject markers, bool done)
    {
        Markers = (JsonObject)markers.DeepClone();
        if (done) Commit("move." + Selected);
        Changed?.Invoke();
    }

    public double[] Position(string marker) =>
        Markers[marker] is JsonArray a ? a.Select(n => n!.GetValue<double>()).ToArray() : [0, 0, 0];

    public async Task AutoPlace()
    {
        var r = await bridge.RigAuto();
        Markers = (JsonObject)r["markers"]!.DeepClone();
        bridge.RigSet(markers: Markers);
        Commit(null);
        Changed?.Invoke();
    }

    public void SetOptions(double? stance = null, bool? palms = null, bool? plantFeet = null, int? fingers = null)
    {
        Stance = stance ?? Stance;
        Palms = palms ?? Palms;
        PlantFeet = plantFeet ?? PlantFeet;
        Fingers = fingers ?? Fingers;
        bridge.RigSet(options: Options);
        Commit(stance is not null ? "stance" : null);
        Changed?.Invoke();
    }

    public void SetClips(List<string>? clips)
    {
        Clips = clips;
        IsDirty = true;
        Changed?.Invoke();
    }

    // ────────────────────────────────────────────────────────────── undo ──
    private string Snapshot() => new JsonObject
    {
        ["markers"] = Markers.DeepClone(),
        ["stance"] = Stance,
        ["palms"] = Palms,
        ["plantFeet"] = PlantFeet,
        ["fingers"] = Fingers,
    }.ToJsonString();

    /// <summary>One undo step per change; quick repeats of the same one (same key) merge.</summary>
    private void Commit(string? key)
    {
        var now = Snapshot();
        if (now == _committed) return;
        var merge = key is not null && key == _lastKey && DateTime.UtcNow - _lastEdit < MergeWindow && _undo.Count > 0;
        if (!merge) _undo.Push(_committed);
        _redo.Clear();
        _committed = now;
        _lastKey = key;
        _lastEdit = DateTime.UtcNow;
        IsDirty = true;
    }

    private void ResetHistory(bool dirty = false)
    {
        _undo.Clear();
        _redo.Clear();
        _committed = Snapshot();
        _lastKey = null;
        IsDirty = dirty;
        Changed?.Invoke();
    }

    public void Undo() => Step(_undo, _redo);
    public void Redo() => Step(_redo, _undo);

    private void Step(Stack<string> from, Stack<string> to)
    {
        if (from.Count == 0) return;
        to.Push(_committed);
        _committed = from.Pop();
        _lastKey = null;
        var s = JsonNode.Parse(_committed)!.AsObject();
        Markers = (JsonObject)s["markers"]!.DeepClone();
        Stance = Number(s["stance"], 1);
        Palms = Bool(s["palms"], true);
        PlantFeet = Bool(s["plantFeet"], true);
        Fingers = (int)Number(s["fingers"], 0);
        bridge.RigSet(markers: Markers, options: Options);
        IsDirty = true;
        Changed?.Invoke();
    }

    // ──────────────────────────────────────────────────────────── saving ──
    public string ToJson(string rigPath) => new JsonObject
    {
        ["schema"] = Schema,
        ["model"] = Path.GetRelativePath(Path.GetDirectoryName(Path.GetFullPath(rigPath))!, ModelPath),
        ["modelPath"] = ModelPath,
        ["height"] = Height,
        ["yaw"] = Yaw,
        ["options"] = new JsonObject { ["stance"] = Stance, ["palms"] = Palms, ["plantFeet"] = PlantFeet, ["fingers"] = Fingers },
        ["clips"] = Clips is null ? null : new JsonArray(Clips.Select(c => (JsonNode)JsonValue.Create(c)!).ToArray()),
        ["markers"] = Markers.DeepClone(),
    }.ToJsonString(new JsonSerializerOptions { WriteIndented = true });

    public void Save(string path)
    {
        File.WriteAllText(path, ToJson(path));
        FilePath = path;
        IsDirty = false;
        Changed?.Invoke();
    }

    /// <summary>The model a rig file belongs to ("Kito.glb"), or null if either is gone.</summary>
    public static string? ModelNameOf(string rigPath)
    {
        try
        {
            if (!File.Exists(rigPath)) return null;
            var root = JsonNode.Parse(File.ReadAllText(rigPath))!.AsObject();
            return Path.GetFileName(FindModel(root, rigPath));
        }
        catch { return null; }
    }

    private static double Number(JsonNode? n, double fallback) => n is JsonValue v && v.TryGetValue(out double d) ? d : fallback;
    private static bool Bool(JsonNode? n, bool fallback) => n is JsonValue v && v.TryGetValue(out bool b) ? b : fallback;
}
