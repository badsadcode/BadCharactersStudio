using System.Windows;
using System.Windows.Controls;

namespace BadCharacters.Studio.Pages;

/// <summary>Export: what goes into the GLB, and the buttons that write it.</summary>
public sealed class ExportPage(StudioContext ctx, Func<Task> exportGlb, Func<Task> saveRecipe, Action saveRig) : StudioPage(ctx)
{
    private sealed record Choice(string Id, string Label)
    {
        public override string ToString() => Label;
    }

    public override void Build()
    {
        H1("Export");
        Note("GLB (glTF 2.0), validator-clean, Unity-Humanoid-compatible skeleton. Right-handed, +Y up, metres. The rig contract is docs/RIG.md in the core.");

        // your own model: its mesh and materials are exactly what you made, so there is little to choose
        var model = new StackPanel();
        Body.Children.Add(model);
        H2("Your model", model);
        var what = Note("", model);
        Note("Your mesh, materials, textures and shape keys, plus our 25-bone skeleton (Unity HumanBodyBones names), skin weights, sockets and the ticked animations.", model);
        var modelRow = new WrapPanel();
        Btn("⬆ Export GLB…", () => _ = exportGlb(), "Your model, skinned and animated", modelRow, primary: true);
        Btn("💾 Save rig…", saveRig, "Markers and settings as a .badrig.json", modelRow);
        Add(modelRow, model);

        var character = new StackPanel();
        Body.Children.Add(character);
        OnSync(() =>
        {
            model.Visibility = Ctx.ModelActive ? Visibility.Visible : Visibility.Collapsed;
            character.Visibility = Ctx.ModelActive ? Visibility.Collapsed : Visibility.Visible;
            what.Text = $"{Ctx.Rig.Name}: {Ctx.ExportClips?.Count ?? Ctx.Clips.Length} animations. Tick them on the Animations page.";
        });

        H2("Mesh", character);
        Combo("Detail", [new Choice("low", "Low"), new("medium", "Medium"), new("high", "High")], c => c.Id, "mesh.detail", character);
        Combo("Shading", [new Choice("smooth", "Smooth"), new("flat", "Flat (faceted)")], c => c.Id, "mesh.shading", character);
        Combo("Rest pose", [new Choice("T", "T-pose"), new("A", "A-pose")], c => c.Id, "rig.restPose", character);
        Check("Fat / muscle blend shapes", "mesh.morphs", true, character);
        Check("Clothes as separate meshes (swap them in the engine)", "mesh.splitGarments", to: character);
        Check("LODs (Name_LOD1, Name_LOD2)", "mesh.lods", to: character);
        Check("Props in the hands (staff, bow, rifle…)", "mesh.exportProps", to: character);

        H2("Animations", character);
        Note("Which clips go in: tick them on the Animations page.", character);
        Check("Upper-body layers (Upper_*)", "mesh.upperLayers", to: character);
        Check("Plant the feet in standing clips", "mesh.plantFeet", true, character);
        Check("Hips and torso turn toward the hands", "mesh.bodyTwist", true, character);
        Check("Keep arms out of the body in tool clips", "mesh.armRoom", true, character);

        H2("Write", character);
        var row = new WrapPanel();
        Btn("⬆ Export GLB…", () => _ = exportGlb(), "Generate from the real recipe and save a .glb", row, primary: true);
        Btn("💾 Save recipe…", () => _ = saveRecipe(), "The editable .badchar.json: reopen it here or in the web app", row);
        Add(row, character);
    }
}
