using FluentValidation;
using LuminaPath.Api.Controllers;

namespace LuminaPath.Api.Validators;

public sealed class SteamIdentifierRequestValidator : AbstractValidator<SteamIdentifierRequest>
{
    public SteamIdentifierRequestValidator()
    {
        RuleFor(request => request.Identifier)
            .NotEmpty()
            .MaximumLength(SteamIdentifierRequest.MaxIdentifierLength);
    }
}
