using System.Windows.Controls;

namespace BadCharacters.Studio.Pages;

/// <summary>Export: what goes into the GLB, and the buttons that write it.</summary>
public sealed class ExportPage(StudioContext ctx, Func<Task> exportGlb, Func<Task> saveRecipe) : StudioPage(ctx)
{
    private sealed record Choice(string Id, string Label)
    {
        public override string ToString() => Label;
    }

    public override void Build()
    {
        H1("Export");
        Note("GLB (glTF 2.0), validator-clean, Unity-Humanoid-compatible skeleton. Right-handed, +Y up, metres. The rig contract is docs/RIG.md in the core.");

        H2("Mesh");
        Combo("Detail", [new Choice("low", "Low"), new("medium", "Medium"), new("high", "High")], c => c.Id, "mesh.detail");
        Combo("Shading", [new Choice("smooth", "Smooth"), new("flat", "Flat (faceted)")], c => c.Id, "mesh.shading");
        Combo("Rest pose", [new Choice("T", "T-pose"), new("A", "A-pose")], c => c.Id, "rig.restPose");
        Check("Fat / muscle blend shapes", "mesh.morphs", true);
        Check("Clothes as separate meshes (swap them in the engine)", "mesh.splitGarments");
        Check("LODs (Name_LOD1, Name_LOD2)", "mesh.lods");
        Check("Props in the hands (staff, bow, rifle…)", "mesh.exportProps");

        H2("Animations");
        Note("Which clips go in: tick them on the Animations page.");
        Check("Upper-body layers (Upper_*)", "mesh.upperLayers");
        Check("Plant the feet in standing clips", "mesh.plantFeet", true);
        Check("Hips and torso turn toward the hands", "mesh.bodyTwist", true);
        Check("Keep arms out of the body in tool clips", "mesh.armRoom", true);

        H2("Write");
        var row = new WrapPanel();
        Btn("⬆ Export GLB…", () => _ = exportGlb(), "Generate from the real recipe and save a .glb", row, primary: true);
        Btn("💾 Save recipe…", () => _ = saveRecipe(), "The editable .badchar.json: reopen it here or in the web app", row);
        Add(row);
    }
}
