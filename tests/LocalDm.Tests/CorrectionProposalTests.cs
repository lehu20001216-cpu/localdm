using LocalDm.Core.Hosting;

namespace LocalDm.Tests;

public sealed class CorrectionProposalTests
{
    [Fact]
    public void Private_send_proposals_carry_role_and_target_id_and_never_leak_into_the_text()
    {
        var audio = HostReplyProtocol.Extract("我把录音私发给你。\n〔提议：私发音频|角色=role-a|id=act1-private〕");
        Assert.Equal("我把录音私发给你。", audio.Text);
        var audioProposal = Assert.IsType<HostProposal>(audio.Proposal);
        Assert.Equal(HostProposalKind.SendPrivateCue, audioProposal.Kind);
        Assert.Equal("role-a", audioProposal.RoleId);
        Assert.Equal("act1-private", audioProposal.CueId);

        var clue = HostReplyProtocol.Extract("这张卡只给你看。\n〔提议：私发线索|id=card-secret-1|角色=role-b〕");
        Assert.Equal("这张卡只给你看。", clue.Text);
        var clueProposal = Assert.IsType<HostProposal>(clue.Proposal);
        Assert.Equal(HostProposalKind.SendPrivateClue, clueProposal.Kind);
        Assert.Equal("role-b", clueProposal.RoleId);
        Assert.Equal("card-secret-1", clueProposal.CardId);

        // 字段不全或名字不对时不执行，也不能把协议行当正文上屏。
        var malformed = HostReplyProtocol.Extract("试试。\n〔提议：私发音频|id=act1-private〕");
        Assert.Null(malformed.Proposal);
        Assert.Equal("试试。", malformed.Text);
        Assert.True(malformed.HadProposalLine);
    }

    [Fact]
    public void Revert_tag_is_removed_from_its_own_line()
    {
        var result = CorrectionProposal.Extract("好的，刚才推进早了。\n〔提议：回到上一环节〕");

        Assert.Equal("好的，刚才推进早了。", result.Text);
        Assert.Equal(CorrectionKind.RevertPhase, result.Kind);
    }

    [Fact]
    public void Vote_tag_accepts_windows_newline_and_surrounding_whitespace()
    {
        var result = CorrectionProposal.Extract("票数我记下了。\r\n  〔提议：重新录入票数〕  ");

        Assert.Equal("票数我记下了。", result.Text);
        Assert.Equal(CorrectionKind.CorrectVote, result.Kind);
    }

    [Fact]
    public void Inline_tag_is_preserved_without_a_proposal()
    {
        const string reply = "要不要〔提议：回到上一环节〕呢";
        var result = CorrectionProposal.Extract(reply);

        Assert.Null(result.Kind);
        Assert.Equal(reply, result.Text);
    }

    [Fact]
    public void Ordinary_reply_is_unchanged()
    {
        var result = CorrectionProposal.Extract("普通回答");

        Assert.Equal("普通回答", result.Text);
        Assert.Null(result.Kind);
    }
}
