namespace LuminaPath.Core.Interfaces
{
    public interface IMyMedia : IBasicInfo
    {
        public int Priority { get; set; }

        public int MediaId { get; }

        public string LuminaUserId { get; set; }
    }
}
