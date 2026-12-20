using NextPlayer.Contracts;
namespace NextPlayer.Infrastructure.Configuration;

public sealed class SerilogAppLog(Serilog.ILogger logger) : IAppLog
{
    public void Info(string message) => logger.Information("{Message}", message);
    public void Error(Exception exception, string message) => logger.Error(exception, "{Message}", message);
}
