using System.Text.Json;
using NextPlayer.Contracts;
using NextPlayer.Domain.Models;
namespace NextPlayer.Infrastructure.Configuration;

public sealed class JsonSettingsStore(string path, IAppLog log) : ISettingsStore
{
    private readonly SemaphoreSlim gate = new(1, 1);
    public async Task<PlayerSettings> LoadAsync(CancellationToken cancellationToken)
    {
        await gate.WaitAsync(cancellationToken);
        try
        {
            if (!File.Exists(path)) return new();
            await using var stream = File.OpenRead(path);
            return PlayerSettings.Validate(await JsonSerializer.DeserializeAsync<PlayerSettings>(stream, cancellationToken: cancellationToken)
                ?? throw new InvalidDataException("설정 파일이 비어 있습니다."));
        }
        catch (Exception e) when (e is JsonException or InvalidDataException)
        {
            log.Error(e, "Invalid settings preserved; loading defaults");
            throw new InvalidDataException("설정 파일이 손상되었거나 지원하지 않는 버전입니다. 원본을 보존했습니다.", e);
        }
        finally { gate.Release(); }
    }
    public async Task SaveAsync(PlayerSettings settings, CancellationToken cancellationToken)
    {
        PlayerSettings.Validate(settings);
        await gate.WaitAsync(cancellationToken);
        var temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
            if (File.Exists(path))
            {
                try
                {
                    var old = JsonSerializer.Deserialize<PlayerSettings>(await File.ReadAllTextAsync(path, cancellationToken));
                    PlayerSettings.Validate(old ?? throw new InvalidDataException("Empty settings"));
                }
                catch (Exception e) when (e is JsonException or InvalidDataException)
                {
                    var backup = path + ".invalid-" + Guid.NewGuid().ToString("N") + ".json";
                    File.Copy(path, backup, false);
                    log.Info($"Preserved invalid settings at {backup}");
                }
            }
            await File.WriteAllTextAsync(temp, JsonSerializer.Serialize(settings, new JsonSerializerOptions { WriteIndented = true }), cancellationToken);
            cancellationToken.ThrowIfCancellationRequested();
            File.Move(temp, path, true);
        }
        finally
        {
            try { if (File.Exists(temp)) File.Delete(temp); }
            finally { gate.Release(); }
        }
    }
}
