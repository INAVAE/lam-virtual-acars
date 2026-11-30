using LamAcars.Core.Models;

namespace LamAcars.Core.Aircraft;

/// <summary>
/// iniBuilds A380 (títulos «A380-800 RR Basic», «A380-800 EA Basic»…). La APU del
/// A380 es un sistema propio: «APU PCT RPM» se queda en 100 % todo el vuelo, así que
/// el conector la veía siempre encendida y nunca registraba el arranque ni el apagado.
///
/// Se toma del panel (variables vistas en el Behavior viewer del modelo
/// function_a388_interior / a388_cockpit.xml): la APU está en marcha con el
/// interruptor MASTER SW en ON (<see cref="ApuMaster"/>) y la luz AVAIL del botón
/// START encendida (<see cref="ApuAvailable"/>, la APU llegó a régimen). Al poner
/// MASTER SW en OFF la luz se apaga y la APU cuenta como apagada.
/// </summary>
public sealed class IniBuildsA380Adapter : GenericAdapter
{
    public const string ApuMaster = "L:INI_APU_MASTER_SWITCH";
    public const string ApuStart = "L:INI_APU_START_BUTTON";
    public const string ApuAvailable = "L:INI_APU_AVAILABLE";
    public const string ApuMasterFault = "L:INI_APU_MASTER_FAULT";
    public const string ApuBleed = "L:INI_AIR_BLEED_APU";
    public const string ApuGenA = "L:INI_GEN_APU_A_SWITCH";
    public const string ApuGenB = "L:INI_GEN_APU_B_SWITCH";

    private static readonly string[] ApuPanel = { ApuMaster, ApuStart, ApuAvailable, ApuMasterFault, ApuBleed, ApuGenA, ApuGenB };

    public override string Name => "iniBuilds A380";

    public override bool Matches(AircraftIdentity aircraft)
    {
        bool Has(string? text, string value) => text?.Contains(value, StringComparison.OrdinalIgnoreCase) ?? false;
        var a380 = Has(aircraft.Title, "A380") || Has(aircraft.AtcModel, "A388") || Has(aircraft.AtcModel, "A380");
        return a380 || (Has(aircraft.Title, "iniBuilds") && Has(aircraft.Title, "380"));
    }

    public override IReadOnlyList<SimVar> Variables { get; } =
        new GenericAdapter().Variables.Concat(ApuPanel.Select(name => new SimVar(name, "number"))).ToArray();

    public override IReadOnlyList<string> Diagnostics { get; } = ApuPanel.Concat(ApuDiagnostics).ToArray();

    public override SimSample Map(IReadOnlyDictionary<string, double> values, DateTimeOffset time, bool paused)
    {
        var sample = base.Map(values, time, paused);
        bool On(string name) => values.TryGetValue(name, out var x) && double.IsFinite(x) && x > 0.5;
        // Si el avión no publica sus variables, la APU queda sin dato: la estándar (100 % fija) no sirve.
        bool? apu = values.ContainsKey(ApuMaster) || values.ContainsKey(ApuAvailable) ? On(ApuMaster) && On(ApuAvailable) : null;
        return sample with { ApuRunning = apu };
    }
}
