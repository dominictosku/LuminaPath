using FluentValidation;
using LuminaPath.Core.Dtos;
using LuminaPath.Api.Validators.Rules;

namespace LuminaPath.Api.Validators
{
    public class SeriesDtoValidator : AbstractValidator<SeriesDto>
    {
        public SeriesDtoValidator()
        {
            this.AddTitleRules(x => x.Name);
        }
    }
}
