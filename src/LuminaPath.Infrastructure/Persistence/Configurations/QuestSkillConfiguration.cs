using LuminaPath.Core.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace LuminaPath.Infrastructure.Persistence.Configurations
{
    public class QuestSkillConfiguration : IEntityTypeConfiguration<QuestSkill>
    {
        public void Configure(EntityTypeBuilder<QuestSkill> builder)
        {
        }
    }
}
