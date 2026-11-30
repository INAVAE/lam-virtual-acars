using LamAcars.Core.Aircraft;
using LamAcars.Core.Engine;
using LamAcars.Core.Models;
using Xunit;

namespace LamAcars.Core.Tests;

public class ApuTests
{
    private static List<(string State, DateTimeOffset At)> Run(params (int T, bool? Apu)[] samples)
    {
        var sink = new ListSink();
        var recorder = new FlightRecorder(sink);
        foreach (var (t, apu) in samples) recorder.Process(Samples.Ground(t) with { ApuRunning = apu, FuelTotalKg = 6000 - t });
        return sink.Events
            .Where(e => e.Type == FlightEventTypes.Note && Equals(e.Data["kind"], "apu"))
            .Select(e => ((string)e.Data["state"]!, e.OccurredAt))
            .ToList();
    }

    [Fact]
    public void Registra_encendido_y_apagado_con_la_hora_del_cambio()
    {
        var notes = Run((0, false), (1, false), (10, true), (12, true), (16, true), (100, false), (103, false), (106, false));
        Assert.Equal(new[] { "start", "stop" }, notes.Select(n => n.State));
        Assert.Equal(Samples.T0.AddSeconds(10), notes[0].At);
        Assert.Equal(Samples.T0.AddSeconds(100), notes[1].At);
    }

    [Fact]
    public void Ignora_cambios_de_menos_de_5_segundos()
    {
        var notes = Run((0, false), (1, true), (3, false), (10, false), (11, true), (13, false));
        Assert.Empty(notes);
    }

    [Fact]
    public void Avisa_si_ya_estaba_en_marcha_al_iniciar_ACARS()
    {
        var notes = Run((0, true), (5, true), (60, true));
        Assert.Equal(new[] { "running" }, notes.Select(n => n.State));
    }

    [Fact]
    public void Sin_dato_de_APU_no_registra_nada()
    {
        Assert.Empty(Run((0, null), (10, null)));
    }

    [Fact]
    public void La_bitacora_anota_las_variables_de_la_APU()
    {
        var generic = new GenericAdapter();
        var names = generic.Variables.Select(v => v.Name).ToHashSet();
        Assert.Contains("APU SWITCH", generic.Diagnostics);
        // Toda variable que se anota debe estar en la definición de datos.
        Assert.All(generic.Diagnostics, d => Assert.Contains(d, names));
        var fenix = new FenixAdapter();
        Assert.All(fenix.Diagnostics, d => Assert.Contains(d, fenix.Variables.Select(v => v.Name)));
    }

    [Theory]
    [InlineData(0.30, false)]
    [InlineData(0.96, true)]
    public void El_generico_usa_las_RPM_de_la_APU(double rpm, bool running)
    {
        var s = new GenericAdapter().Map(new Dictionary<string, double> { ["SIM ON GROUND"] = 1, ["APU PCT RPM"] = rpm }, Samples.T0, false);
        Assert.Equal(running, s.ApuRunning);
        Assert.Null(new GenericAdapter().Map(new Dictionary<string, double> { ["SIM ON GROUND"] = 1 }, Samples.T0, false).ApuRunning);
    }

    [Theory]
    [InlineData(1, 450f, true)]
    [InlineData(0, 450f, false)]   // selector en OFF: enfriamiento, ya cuenta como apagada
    [InlineData(2, 120f, false)]   // arrancando, aún sin EGT de marcha
    public void PMDG_737_APU_por_selector_y_EGT(byte selector, float egt, bool running)
    {
        var d = new byte[Pmdg737Adapter.Area.Size];
        d[Pmdg737Adapter.ApuSelector] = selector;
        BitConverter.GetBytes(egt).CopyTo(d, Pmdg737Adapter.ApuEgtNeedle);
        var values = new Dictionary<string, double> { ["SIM ON GROUND"] = 1, ["APU PCT RPM"] = 0 };
        var pmdg = new Pmdg737Adapter();
        pmdg.Read(d, values);
        Assert.Equal(running, pmdg.Map(values, Samples.T0, false).ApuRunning);
    }

    [Fact]
    public void PMDG_777_APU_por_su_indicador()
    {
        var d = new byte[Pmdg777Adapter.Area.Size];
        d[Pmdg777Adapter.ApuRunningFlag] = 1;
        var values = new Dictionary<string, double>();
        var pmdg = new Pmdg777Adapter();
        pmdg.Read(d, values);
        Assert.True(pmdg.Map(values, Samples.T0, false).ApuRunning);
    }

    [Theory]
    [InlineData(1, 1, true)]    // MASTER SW en ON y AVAIL: en marcha
    [InlineData(1, 0, false)]   // arrancando: solo la luz ON, aún sin AVAIL
    [InlineData(0, 1, false)]   // prueba de luces con la APU apagada
    [InlineData(0, 0, false)]
    public void Fenix_APU_por_master_y_AVAIL(double master, double avail, bool running)
    {
        var values = new Dictionary<string, double>
        {
            ["SIM ON GROUND"] = 1,
            ["APU PCT RPM"] = 0,
            [FenixAdapter.ApuMaster] = master,
            [FenixAdapter.ApuAvailLight] = avail,
        };
        Assert.Equal(running, new FenixAdapter().Map(values, Samples.T0, false).ApuRunning);
    }

    [Fact]
    public void Fenix_arrancando_con_luz_ON_no_cuenta_como_en_marcha()
    {
        var values = new Dictionary<string, double>
        {
            ["SIM ON GROUND"] = 1,
            [FenixAdapter.ApuMaster] = 1,
            [FenixAdapter.ApuStartOnLight] = 1,
            [FenixAdapter.ApuAvailLight] = 0,
        };
        Assert.False(new FenixAdapter().Map(values, Samples.T0, false).ApuRunning);
        Assert.Equal("L:I_OH_ELEC_APU_START_U", FenixAdapter.ApuAvailLight);
    }

    [Fact]
    public void Fenix_sin_sus_variables_usa_las_estandar()
    {
        var s = new FenixAdapter().Map(new Dictionary<string, double> { ["SIM ON GROUND"] = 1, ["APU PCT RPM"] = 0.97 }, Samples.T0, false);
        Assert.True(s.ApuRunning);
    }
}

public class IniBuildsA380ApuTests
{
    private static SimSample Map(double master, double avail, double rpm = 1) =>
        new IniBuildsA380Adapter().Map(new Dictionary<string, double>
        {
            ["SIM ON GROUND"] = 1,
            ["APU PCT RPM"] = rpm,
            [IniBuildsA380Adapter.ApuMaster] = master,
            [IniBuildsA380Adapter.ApuAvailable] = avail,
        }, Samples.T0, false);

    [Theory]
    [InlineData(0, 0, false)]
    [InlineData(1, 0, false)] // MASTER SW en ON, arrancando: todavía sin AVAIL
    [InlineData(1, 1, true)]
    [InlineData(0, 1, false)] // MASTER SW en OFF: la APU se está apagando
    public void La_APU_se_toma_de_MASTER_SW_y_AVAIL(double master, double avail, bool running) =>
        Assert.Equal(running, Map(master, avail).ApuRunning);

    [Fact]
    public void Ignora_el_APU_PCT_RPM_fijo_en_100()
    {
        Assert.False(Map(0, 0, rpm: 1).ApuRunning);
    }

    [Fact]
    public void Sin_sus_variables_la_APU_queda_sin_dato()
    {
        var s = new IniBuildsA380Adapter().Map(new Dictionary<string, double> { ["SIM ON GROUND"] = 1, ["APU PCT RPM"] = 1 }, Samples.T0, false);
        Assert.Null(s.ApuRunning);
    }

    [Fact]
    public void Pide_y_vigila_las_variables_del_panel()
    {
        var a380 = new IniBuildsA380Adapter();
        var names = a380.Variables.Select(v => v.Name).ToHashSet();
        Assert.Contains(IniBuildsA380Adapter.ApuMaster, names);
        Assert.Contains(IniBuildsA380Adapter.ApuAvailable, names);
        Assert.All(a380.Diagnostics, d => Assert.Contains(d, names));
    }

    [Fact]
    public void El_vuelo_registra_el_arranque_y_el_apagado()
    {
        var sink = new ListSink();
        var recorder = new FlightRecorder(sink);
        var adapter = new IniBuildsA380Adapter();
        void Step(int t, double master, double avail) =>
            recorder.Process(adapter.Map(new Dictionary<string, double>
            {
                ["SIM ON GROUND"] = 1,
                ["PLANE LATITUDE"] = 19.43,
                ["PLANE LONGITUDE"] = -99.07,
                ["APU PCT RPM"] = 1,
                ["FUEL TOTAL QUANTITY WEIGHT"] = 400000,
                [IniBuildsA380Adapter.ApuMaster] = master,
                [IniBuildsA380Adapter.ApuAvailable] = avail,
            }, Samples.T0.AddSeconds(t), false));

        Step(0, 0, 0);
        Step(10, 1, 0);   // MASTER SW en ON
        Step(20, 1, 0);   // START pulsado, arrancando
        Step(60, 1, 1);   // AVAIL
        Step(70, 1, 1);
        Step(600, 0, 0);  // MASTER SW en OFF
        Step(610, 0, 0);

        var notes = sink.Events.Where(e => e.Type == FlightEventTypes.Note && Equals(e.Data["kind"], "apu")).ToList();
        Assert.Equal(new[] { "start", "stop" }, notes.Select(n => (string)n.Data["state"]!));
        Assert.Equal(Samples.T0.AddSeconds(60), notes[0].OccurredAt);
        Assert.Equal(Samples.T0.AddSeconds(600), notes[1].OccurredAt);
        Assert.True(recorder.ApuReported);
    }
}
