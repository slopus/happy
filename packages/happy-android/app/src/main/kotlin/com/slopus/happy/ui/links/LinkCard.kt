package com.slopus.happy.ui.links

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.links.PlaceLink
import com.slopus.happy.links.ShownLink
import com.slopus.happy.ui.cards.CardListSpec
import com.slopus.happy.ui.cards.CardTile
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.conversation.ConversationRowSpec
import com.slopus.happy.ui.theme.HappyTheme

object LinkTags {
    const val CARD = "link.card"
    const val PLACE = "link.place"
}

/**
 * Where [link] opens, said beside its title, which an agent wrote:
 * "On core · localhost:5173", or that it doesn't open here.
 */
@Composable
fun linkPlace(link: PlaceLink, computerName: String?): String = when (link) {
    is PlaceLink.Computer -> if (computerName.isNullOrBlank()) link.address else stringResource(R.string.links_on, computerName) + " · " + link.address
    is PlaceLink.Web -> link.url
    PlaceLink.Unknown -> stringResource(R.string.links_unavailable)
}

/** A link an agent showed, in the transcript's result card, as a Space's ([com.slopus.happy.ui.spaces.SpaceCard]): the whole card opens it. */
@Composable
fun LinkCard(shown: ShownLink, open: (ShownLink) -> Unit, modifier: Modifier = Modifier) {
    val colors = HappyTheme.colors
    val opens = shown.link != PlaceLink.Unknown
    Row(
        modifier.fillMaxWidth().padding(horizontal = ConversationRowSpec.marginHorizontal, vertical = ConversationRowSpec.marginVertical)
            .testTag(LinkTags.CARD).clip(RoundedCornerShape(ConversationRowSpec.cardRadius)).background(colors.surfaceHigh)
            .clickable(enabled = opens, role = Role.Button) { open(shown) }.padding(ConversationRowSpec.cardPadding),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        CardTile(Ionicon.LinkOutline, if (opens) RowTile.Blue else RowTile.Gray)
        Column(Modifier.weight(1f).padding(horizontal = CardListSpec.tileGap)) {
            Text(shown.title, style = CardListSpec.title.copy(fontWeight = FontWeight.SemiBold), color = colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(
                linkPlace(shown.link, shown.computerName), style = ConversationRowSpec.notice, color = colors.textSecondary,
                maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag(LinkTags.PLACE),
            )
        }
        if (opens) Icon(Ionicon.ChevronForward, 18.dp, colors.textSecondary)
    }
}
