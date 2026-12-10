using FluentValidation;
using LuminaPath.Core.Dtos;
using LuminaPath.Api.Validators.Rules;

namespace LuminaPath.Api.Validators
{
    public class GamesDtoValidator : AbstractValidator<GamesDto>
    {
        public GamesDtoValidator()
        {
            this.AddTitleRules(x => x.Name);
        }
    }
}
