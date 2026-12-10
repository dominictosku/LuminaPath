using FluentValidation;
using LuminaPath.Core.Dtos;
using LuminaPath.Api.Validators.Rules;

namespace LuminaPath.Api.Validators
{
    public class MoviesDtoValidator : AbstractValidator<MoviesDto>
    {
        public MoviesDtoValidator()
        {
            this.AddTitleRules(x => x.Name);
        }
    }
}
