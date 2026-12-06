# LAM ACARS Connector

Aplicación de Windows (.NET 8, WPF, SimConnect de MSFS 2020 y 2024) que lee la telemetría del simulador y la envía a LAM Virtual ACARS. Ve qué simulador está abierto (`FlightSimulator.exe` o `FlightSimulator2024.exe`) y carga su SimConnect.dll: la de 2024 junto a `LamAcars.exe` y la de 2020 en `msfs2020\` (ver `LamAcars.Core/Simulators.cs`).

Estado: **pendiente, Fase 4.** El contrato con la plataforma está en `docs/integrations/acars-api.md` y la estrategia de telemetría en `docs/decisions/0004-telemetria-en-lotes.md`.
