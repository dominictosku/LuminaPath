using FluentValidation;
using LuminaPath.Core.Dtos;
using LuminaPath.Api.Validators.Rules;

namespace LuminaPath.Api.Validators
{
    public class AnimesDtoValidator : AbstractValidator<AnimesDto>
    {
        public AnimesDtoValidator()
        {
            this.AddTitleRules(x => x.Name);
        }
    }
}
