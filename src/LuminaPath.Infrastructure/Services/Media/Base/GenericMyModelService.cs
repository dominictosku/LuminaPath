using LuminaPath.Core.Entities.Results;
using LuminaPath.Core.Entities;
using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Mapping;
using Microsoft.EntityFrameworkCore;
using System.Linq.Expressions;
using LuminaPath.Infrastructure.Identity;

namespace LuminaPath.Infrastructure.Services.ModelServices.Base
{
    abstract public class GenericMyModelService<TEntity> : IGenericMyModelService<TEntity> where TEntity : class, IBasicInfo, IMyMedia
    {
        protected readonly IObjectMapper _mapper;
        protected readonly IDbContextFactory<LuminaPathDbContext> _dbContextFactory;

        public virtual string[] Includes { get; set; } = [];
        protected abstract Func<IQueryable<TEntity>, IOrderedQueryable<TEntity>> DefaultOrderBy { get; }
        protected virtual string DuplicateMediaMessage => "This media is already added";

        public GenericMyModelService(IDbContextFactory<LuminaPathDbContext> dbContextFactory, IObjectMapper mapper)
        {
            _dbContextFactory = dbContextFactory;
            _mapper = mapper;
        }

        protected async Task<LuminaPathDbContext> GetDbContextAsync()
        {
            return await _dbContextFactory.CreateDbContextAsync();
        }

        protected DbSet<TEntity> GetEntities(LuminaPathDbContext dbContext)
        {
            return dbContext.Set<TEntity>();
        }

        public virtual async Task<List<TEntity>> GetAll()
        {
            await using var dbContext = await GetDbContextAsync();
            IQueryable<TEntity> query = GetEntities(dbContext).AsNoTracking();
            return await QueryDefaultIncludes(query).ToListAsync();
        }

        public async Task<List<TEntity>> GetMyMedia(string UserId, Expression<Func<TEntity, bool>>? filter = null, CancellationToken cancellationToken = default)
        {
            await using var context = await _dbContextFactory.CreateDbContextAsync(cancellationToken);
            IQueryable<TEntity> entities = GetEntities(context).AsNoTracking();
            entities = entities.Where(g => g.LuminaUserId == UserId);
            entities = QueryDefaultIncludes(entities);
            entities = PrepareEntity(entities, filter, DefaultOrderBy);
            return await entities.ToListAsync(cancellationToken);
        }

        public virtual async Task<PaginatedList<TEntity>> GetAllPaginated(
            string UserId,
            MediaFilter mediaFilter,
            Expression<Func<TEntity, bool>>? filter = null,
            Func<IQueryable<TEntity>, IOrderedQueryable<TEntity>>? orderBy = null)
        {
            Expression<Func<TEntity, bool>> userFilter = g => g.LuminaUserId == UserId;
            var combinedFilter = filter is null ? userFilter : CombineFilters(userFilter, filter);
            return await GetAllPaginated<TEntity>(mediaFilter, Includes, combinedFilter, orderBy);
        }

        public virtual async Task<PaginatedList<Dto>> GetAllPaginated<Dto>(
            MediaFilter mediaFilter,
            IEnumerable<string> includes,
            Expression<Func<TEntity, bool>>? filter = null,
            Func<IQueryable<TEntity>, IOrderedQueryable<TEntity>>? orderBy = null)
        {
            await using var dbContext = await GetDbContextAsync();
            IQueryable<TEntity> entities = GetEntities(dbContext).AsNoTracking();
            // Release dates can be equal or absent across page boundaries.
            var priorities = mediaFilter.SelectedPriorities();
            if (priorities.Length > 0)
            {
                entities = entities.Where(entry => priorities.Contains(entry.Priority));
            }

            if (mediaFilter.SortBy is "priority-asc" or "priority-desc")
            {
                var direction = mediaFilter.SortBy == "priority-asc" ? 1 : -1;
                orderBy = query => query.OrderBy(entry => entry.Priority == 0 ? 5 : direction * entry.Priority);
            }

            var sort = orderBy ?? DefaultOrderBy;
            entities = PrepareEntity(entities, filter, query => sort(query).ThenBy(item => item.Id), includes);

            var paginatedEntities = await CreatePaginatedList(entities, mediaFilter.Paging);

            if (typeof(Dto) == typeof(TEntity))
            {
                return (PaginatedList<Dto>)(object)paginatedEntities;
            }

            var mappedEntities = _mapper.Map<IEnumerable<TEntity>, IEnumerable<Dto>>(paginatedEntities);
            return PaginationFactory.FromMapped(paginatedEntities, mappedEntities, mediaFilter.Paging);
        }

        public virtual async Task<TEntity> GetById(int? id, string userId, IEnumerable<string>? includes = null)
        {
            if (id == null)
                throw new ArgumentNullException(nameof(id), "No id given");
            if (string.IsNullOrWhiteSpace(userId))
                throw new KeyNotFoundException("Entity not found");

            await using (var dbContext = await GetDbContextAsync())
            {
                IQueryable<TEntity> entities = GetEntities(dbContext).AsNoTracking();
                if (includes != null)
                {
                    entities = includes.Aggregate(entities, (current, include) => current.Include(include));
                }

                return await entities.FirstOrDefaultAsync(e => e.Id == id && e.LuminaUserId == userId)
                    ?? throw new KeyNotFoundException("Entity not found");
            }
        }

        public async Task<Result<TEntity, FailedResult>> PostAsync(TEntity viewModel, ILuminaUser? user)
        {
            if (user == null)
                return new FailedResult("User not found, please login");

            await using var dbContext = await GetDbContextAsync();
            if (await IsMediaAlreadyAddedAsync(dbContext, viewModel.MediaId, viewModel.Id, user.Id))
            {
                return new FailedResult(DuplicateMediaMessage);
            }

            viewModel.LuminaUserId = user.Id;
            await PrepareForSaveAsync(dbContext, viewModel, user);

            var entities = GetEntities(dbContext);
            await entities.AddAsync(viewModel);
            await dbContext.SaveChangesAsync();
            return viewModel;
        }

        public Task<Result<TEntity, FailedResult>> PutAsync(TEntity viewModel, ILuminaUser? user)
            => PutAsync(viewModel, user, preservePriority: false);

        public async Task<Result<TEntity, FailedResult>> PutAsync(TEntity viewModel, ILuminaUser? user, bool preservePriority)
        {
            if (user == null)
                return new FailedResult("User not found, please login");

            var id = viewModel.Id;
            await using var dbContext = await GetDbContextAsync();
            var entities = GetEntities(dbContext);
            var existing = await entities.FirstOrDefaultAsync(e => e.Id == id && e.LuminaUserId == user.Id);
            if (existing is null)
            {
                return FailedResult.NotFound("Entity not found");
            }

            if (await IsMediaAlreadyAddedAsync(dbContext, viewModel.MediaId, id, user.Id))
            {
                return new FailedResult(DuplicateMediaMessage);
            }

            // Always preserve server-owned user ownership and copy only scalar
            // values onto the tracked entity so detached navigations cannot be
            // overposted or clobbered.
            viewModel.LuminaUserId = existing.LuminaUserId;
            if (preservePriority)
            {
                viewModel.Priority = existing.Priority;
            }
            await PrepareForSaveAsync(dbContext, viewModel, user);
            dbContext.Entry(existing).CurrentValues.SetValues(viewModel);

            try
            {
                await dbContext.SaveChangesAsync();
            }
            catch (DbUpdateConcurrencyException)
            {
                if (!await EntityExistsAsync(id, dbContext))
                {
                    return FailedResult.NotFound("Entity not found");
                }

                return FailedResult.Conflict("The record was modified by another request. Please reload and try again.");
            }

            return existing;
        }

        protected virtual Task PrepareForSaveAsync(LuminaPathDbContext dbContext, TEntity viewModel, ILuminaUser user)
        {
            return Task.CompletedTask;
        }

        public async Task DeleteMyData(ILuminaUser user)
        {
            await using var context = await GetDbContextAsync();
            var myEntities = GetEntities(context).Where(g => g.LuminaUserId == user.Id);
            if (context.Database.IsRelational())
            {
                await myEntities.ExecuteDeleteAsync();
                return;
            }

            context.RemoveRange(myEntities);
            await context.SaveChangesAsync();
        }

        public virtual async Task<Result<int, FailedResult>> DeleteAsync(int? id, ILuminaUser? user)
        {
            if (id == null)
                return FailedResult.NotFound("Entry not found");
            if (user == null)
                return new FailedResult("User not found, please login");

            await using var dbContext = await GetDbContextAsync();
            var entities = GetEntities(dbContext);
            var entity = await entities.FirstOrDefaultAsync(entity => entity.Id == id.Value && entity.LuminaUserId == user.Id);
            if (entity == null)
            {
                return FailedResult.NotFound("Entry not found");
            }

            entities.Remove(entity);

            try
            {
                await dbContext.SaveChangesAsync();
            }
            catch (DbUpdateConcurrencyException)
            {
                if (!await EntityExistsAsync(id.Value, dbContext))
                {
                    return FailedResult.NotFound("Entry not found");
                }

                return FailedResult.Conflict("The record was modified by another request. Please reload and try again.");
            }

            return id.Value;
        }

        protected virtual async Task<PaginatedList<TEntity>> CreatePaginatedList(IQueryable<TEntity> entities, Paging paging)
        {
            return await PaginationFactory.CreateAsync(entities, paging);
        }

        protected virtual PaginatedList<TDto> CreatePaginatedList<TDto>(IEnumerable<TDto> entities, Paging paging)
        {
            return PaginationFactory.Create(entities, paging);
        }

        protected virtual IQueryable<TEntity> PrepareEntity(
            IQueryable<TEntity> entities,
            Expression<Func<TEntity, bool>>? filter = null,
            Func<IQueryable<TEntity>, IOrderedQueryable<TEntity>>? orderBy = null,
            IEnumerable<string>? includes = null)
        {
            return QueryableHelper.Prepare(entities, filter, orderBy, includes);
        }

        private IQueryable<TEntity> QueryDefaultIncludes(IQueryable<TEntity> query)
        {
            return Includes.Aggregate(query, (current, include) => current.Include(include));
        }

        protected abstract Task<bool> IsMediaAlreadyAddedAsync(LuminaPathDbContext context, int mediaId, int myId, string userId);

        protected Task<bool> EntityExistsAsync(int id, LuminaPathDbContext dbContext)
        {
            return dbContext.Set<TEntity>().AsNoTracking().AnyAsync(e => e.Id == id);
        }

        private static Expression<Func<TEntity, bool>> CombineFilters(
            Expression<Func<TEntity, bool>> first,
            Expression<Func<TEntity, bool>> second)
        {
            var parameter = Expression.Parameter(typeof(TEntity), "entity");
            var left = new ParameterReplaceVisitor(first.Parameters[0], parameter).Visit(first.Body);
            var right = new ParameterReplaceVisitor(second.Parameters[0], parameter).Visit(second.Body);
            return Expression.Lambda<Func<TEntity, bool>>(Expression.AndAlso(left, right), parameter);
        }

        private sealed class ParameterReplaceVisitor(ParameterExpression source, ParameterExpression target) : ExpressionVisitor
        {
            protected override Expression VisitParameter(ParameterExpression node)
                => node == source ? target : base.VisitParameter(node);
        }
    }
}
