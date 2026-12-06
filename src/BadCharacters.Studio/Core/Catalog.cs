using System.Text.Json;
using System.Text.Json.Serialization;

namespace BadCharacters.Studio.Core;

/// <summary>
/// Everything the core knows how to make: styles, races, themes, garments, sliders, clip
/// categories. Sent by the web page when it starts (web/src/worker.ts, <c>catalog()</c>), so the
/// Studio never keeps its own copy of these lists and can't drift from the generator.
/// </summary>
public sealed class Catalog
{
    public List<Named> Styles { get; set; } = [];
    public List<Named> Races { get; set; } = [];
    public List<ThemeInfo> Themes { get; set; } = [];
    public List<Named> Presets { get; set; } = [];
    public List<SlotInfo> Slots { get; set; } = [];
    public List<Named> Patterns { get; set; } = [];
    public List<ShapeSlider> ShapeSliders { get; set; } = [];
    public List<Named> HeadPresets { get; set; } = [];
    public List<ClipCategory> ClipCategories { get; set; } = [];
    public List<string> SkinTones { get; set; } = [];
    public List<string> HairColors { get; set; } = [];
    public List<string> Eyes { get; set; } = [];
    public List<string> Mouths { get; set; } = [];
    public List<string> Brows { get; set; } = [];

    public static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };
}

public sealed class Named
{
    public string Id { get; set; } = "";
    public string Label { get; set; } = "";
    public string? Blurb { get; set; }
    public override string ToString() => Label;
}

public sealed class ThemeInfo
{
    public string Id { get; set; } = "";
    public string Label { get; set; } = "";
    public string Genre { get; set; } = "";
    public override string ToString() => $"{Label} · {Genre}";
}

public sealed class SlotInfo
{
    public string Id { get; set; } = "";
    public List<GarmentInfo> Garments { get; set; } = [];
}

public sealed class GarmentInfo
{
    public string Id { get; set; } = "";
    public string Label { get; set; } = "";
    public string Kind { get; set; } = "";
    public override string ToString() => Label;
}

public sealed class ShapeSlider
{
    public string Key { get; set; } = "";
    public string Label { get; set; } = "";
    public string Group { get; set; } = "";
}

public sealed class ClipCategory
{
    public string Id { get; set; } = "";
    public string Label { get; set; } = "";
    public string Icon { get; set; } = "";
    /// <summary>JS regex source; the ones the core uses are plain enough for .NET Regex.</summary>
    public string Pattern { get; set; } = "";

    [JsonIgnore] public System.Text.RegularExpressions.Regex? Match { get; set; }
}

/// <summary>What the page reports after each build.</summary>
public sealed class BuildStats
{
    public string Name { get; set; } = "";
    public int Triangles { get; set; }
    public int Unoptimized { get; set; }
    public int Vertices { get; set; }
    public int Bones { get; set; }
    public int Clips { get; set; }
    public int Morphs { get; set; }
    public double Height { get; set; }
    public double GenMs { get; set; }
}
