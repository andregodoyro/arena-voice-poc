using ArenaVoicePocBackend.Domain.DTOs;

namespace ArenaVoicePocBackend.Services;

public interface IAdminSecurityService
{
    Task<SecurityOverviewDto> GetOverviewAsync(CancellationToken ct = default);
    Task<RotateDeviceKeyResponseDto> RotateDeviceApiKeyAsync(
        RotateDeviceKeyRequestDto dto,
        string actorId,
        string actorName,
        CancellationToken ct = default);
    Task<RevokePreviousKeysResponseDto> RevokePreviousDeviceKeysAsync(
        string actorId,
        string actorName,
        CancellationToken ct = default);
}
