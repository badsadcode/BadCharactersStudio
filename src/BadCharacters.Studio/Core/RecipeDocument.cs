using System.Globalization;
using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace BadCharacters.Studio.Core;

/// <summary>
/// The character being edited: a BadCharacters recipe (<c>.badchar.json</c>) held as plain JSON.
///
/// The Studio deliberately doesn't model the recipe as C# classes. The core owns the schema;
/// the Studio reads and writes values by path ("body.shape.waist") and asks the core for
/// anything smarter. A new recipe field in the core therefore never breaks loading or saving here.
///
/// Undo works on whole-recipe snapshots (a recipe is a few KB). Quick repeated edits of the same
/// value, like a drag or holding an arrow key, merge into one undo step.
/// </summary>
public sealed class RecipeDocument
{
    private JsonObject _root = new();
    private readonly Stack<string> _undo = new();
    private readonly Stack<string> _redo = new();
    private string? _lastPath;
    private DateTime _lastEdit;
    private static readonly TimeSpan MergeWindow = TimeSpan.FromMilliseconds(700);

    /// <summary>Raised after every change. <c>source</c> is the control that made it (so it can skip re-syncing itself).</summary>
    public event Action<RecipeChange>? Changed;

    /// <summary>The file this recipe was opened from or saved to, if any.</summary>
    public string? FilePath { get; set; }
    public bool IsDirty { get; private set; }

    public JsonObject Root => _root;
    public bool CanUndo => _undo.Count > 0;
    public bool CanRedo => _redo.Count > 0;
    public string Name => GetString("name") ?? "Unnamed";

    // ─────────────────────────────────────────────────────────── reading ──
    public JsonNode? Get(string path)
    {
        JsonNode? node = _root;
        foreach (var key in path.Split('.'))
        {
            if (node is not JsonObject obj || !obj.TryGetPropertyValue(key, out node)) return null;
        }
        return node;
    }

    public double GetNumber(string path, double fallback = 0)
    {
        var n = Get(path);
        return n is JsonValue v && v.TryGetValue(out double d) ? d : fallback;
    }

    public string? GetString(string path) => Get(path) is JsonValue v && v.TryGetValue(out string? s) ? s : null;

    public bool GetBool(string path, bool fallback = false) => Get(path) is JsonValue v && v.TryGetValue(out bool b) ? b : fallback;

    // ─────────────────────────────────────────────────────────── writing ──
    /// <summary>Set one value. <c>null</c> removes the key (so the core falls back to its default).</summary>
    public void Set(string path, JsonNode? value, object? source = null)
    {
        Snapshot(path);
        var keys = path.Split('.');
        var obj = _root;
        foreach (var key in keys[..^1])
        {
            if (obj[key] is not JsonObject child)
            {
                child = new JsonObject();
                obj[key] = child;
            }
            obj = child;
        }
        if (value is null) obj.Remove(keys[^1]);
        else obj[keys[^1]] = value;
        IsDirty = true;
        Changed?.Invoke(new RecipeChange(path, source, false));
    }

    public void SetNumber(string path, double value, object? source = null) =>
        Set(path, JsonValue.Create(Math.Round(value, 4)), source);

    /// <summary>Replace the whole recipe (a preset, a reroll, a style change the core worked out).</summary>
    public void Replace(JsonObject recipe, bool frame = false, bool undoable = true)
    {
        if (undoable && _root.Count > 0) Snapshot(null);
        _root = recipe;
        IsDirty = undoable;
        Changed?.Invoke(new RecipeChange(null, null, frame));
    }

    /// <summary>Load from a file: starts a fresh undo history.</summary>
    public void Load(string json, string? filePath)
    {
        _root = JsonNode.Parse(json)?.AsObject() ?? throw new InvalidDataException("Not a JSON object");
        if (_root["body"] is null || _root["outfit"] is null) throw new InvalidDataException("That file is not a BadCharacters recipe");
        _undo.Clear();
        _redo.Clear();
        FilePath = filePath;
        IsDirty = false;
        Changed?.Invoke(new RecipeChange(null, null, true));
    }

    public string ToJson(bool indented = true) => _root.ToJsonString(new JsonSerializerOptions { WriteIndented = indented });

    public void MarkSaved(string path)
    {
        FilePath = path;
        IsDirty = false;
    }

    /// <summary>A deep copy, for handing to the core.</summary>
    public JsonObject Clone() => JsonNode.Parse(_root.ToJsonString())!.AsObject();

    // ───────────────────────────────────────────────────────────── undo ──
    private void Snapshot(string? path)
    {
        var now = DateTime.UtcNow;
        bool merge = path is not null && path == _lastPath && now - _lastEdit < MergeWindow;
        _lastPath = path;
        _lastEdit = now;
        if (merge) return;
        _undo.Push(_root.ToJsonString());
        _redo.Clear();
    }

    public void Undo() => Step(_undo, _redo);
    public void Redo() => Step(_redo, _undo);

    private void Step(Stack<string> from, Stack<string> to)
    {
        if (from.Count == 0) return;
        to.Push(_root.ToJsonString());
        _root = JsonNode.Parse(from.Pop())!.AsObject();
        _lastPath = null;
        IsDirty = true;
        Changed?.Invoke(new RecipeChange(null, null, false));
    }

    // ──────────────────────────────────────────────────────────── helpers ──
    /// <summary>Parse a number typed by a human: "1.5", "1,5", " -0.25 ".</summary>
    public static bool TryParseNumber(string text, out double value) =>
        double.TryParse(text.Trim().Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out value)
        && double.IsFinite(value);
}

/// <param name="Path">the value that changed, or null when the whole recipe was replaced</param>
/// <param name="Source">the control that made the change</param>
/// <param name="Frame">re-frame the camera (new character, different size)</param>
public sealed record RecipeChange(string? Path, object? Source, bool Frame);
