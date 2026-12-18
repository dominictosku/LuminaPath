using LuminaPath.Core.Interfaces;
using System.ComponentModel.DataAnnotations;

namespace LuminaPath.Core.Dtos;

public abstract class UserMediaDto : IBasicInfo
{
    public int Id { get; set; }

    // Omitted on updates preserves the stored value. Zero explicitly clears it.
    [Range(0, 4)]
    public int? Priority { get; set; }
}
