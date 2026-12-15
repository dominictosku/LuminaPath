using System.Linq.Expressions;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.ModelServices.Base;

internal static class QueryableHelper
{
    public static IQueryable<TEntity> Prepare<TEntity>(
        IQueryable<TEntity> entities,
        Expression<Func<TEntity, bool>>? filter = null,
        Func<IQueryable<TEntity>, IOrderedQueryable<TEntity>>? orderBy = null,
        IEnumerable<string>? includes = null)
        where TEntity : class
    {
        if (filter is not null)
        {
            entities = entities.Where(filter);
        }

        if (includes is not null)
        {
            foreach (var include in includes)
            {
                if (!string.IsNullOrWhiteSpace(include))
                {
                    entities = entities.Include(include);
                }
            }
        }

        if (orderBy is not null)
        {
            entities = orderBy(entities);
        }

        return entities;
    }
}
