package com.slopus.happy.ui.components

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.Dp
import com.slopus.happy.R
import com.slopus.happy.ui.theme.RnLineHeightStyle

/**
 * The Ionicons glyphs happy-app uses, from the same icon font
 * (@expo/vector-icons 15.0.x, glyphmaps/Ionicons.json; MIT). Add entries as screens need them.
 */
enum class Ionicon(val codepoint: Int) {
    CardOutline(0xf1e8), // card-outline
    CloudUploadOutline(0xf260), // cloud-upload-outline
    Pin(0xf4ba), // pin
    PinOutline(0xf4bb), // pin-outline
    LocationOutline(0xf3c5), // location-outline
    AtOutline(0xf14f), // at-outline
    FileTrayOutline(0xf2f9), // file-tray-outline
    HappyOutline(0xf362), // happy-outline
    /** Android's own Share (Material's three joined dots, [MaterialSymbols.Share]), never the iOS box and arrow; drawn as its vector, not from the font. */
    Share(0),
    OpenOutline(0xf488), // open-outline
    MoveOutline(0xf464), // move-outline
    ArrowUndoOutline(0xf143), // arrow-undo-outline
    ArrowRedoOutline(0xf13d), // arrow-redo-outline
    SwapVerticalOutline(0xf5b4), // swap-vertical-outline
    ArrowDown(0xf12d), // arrow-down
    BrowsersOutline(0xf1b5), // browsers-outline
    Add(0xf103), // add
    AddOutline(0xf107), // add-outline
    AlbumsOutline(0xf110), // albums-outline
    AlertCircleOutline(0xf114), // alert-circle-outline
    AnalyticsOutline(0xf11c), // analytics-outline
    AppsOutline(0xf122), // apps-outline
    GridOutline(0xf356), // grid-outline
    BookOutline(0xf1a6), // book-outline
    ShareSocialOutline(0xf575), // share-social-outline
    ArrowForward(0xf133), // arrow-forward
    AddCircleOutline(0xf105), // add-circle-outline
    Archive(0xf124), // archive
    ArchiveOutline(0xf125), // archive-outline
    ArrowBack(0xf127), // arrow-back
    ArrowDownOutline(0xf131), // arrow-down-outline
    ArrowDownCircleOutline(0xf12f), // arrow-down-circle-outline
    ArrowUp(0xf145), // arrow-up
    BugOutline(0xf1bb), // bug-outline
    BulbOutline(0xf1c1), // bulb-outline
    CalendarOutline(0xf1d6), // calendar-outline
    ChatbubbleEllipsesOutline(0xf213), // chatbubble-ellipses-outline
    ChatbubblesOutline(0xf218), // chatbubbles-outline
    Checkbox(0xf21a), // checkbox
    CheckboxOutline(0xf21b), // checkbox-outline
    Checkmark(0xf21d), // checkmark
    CheckmarkCircle(0xf21e), // checkmark-circle
    CheckmarkCircleOutline(0xf21f), // checkmark-circle-outline
    CheckmarkDoneOutline(0xf225), // checkmark-done-outline
    CheckmarkOutline(0xf227), // checkmark-outline
    ChevronBack(0xf229), // chevron-back
    ChevronDown(0xf232), // chevron-down
    ChevronForward(0xf23b), // chevron-forward
    ChevronUp(0xf241), // chevron-up
    Close(0xf24a), // close
    CloseCircle(0xf24b), // close-circle
    CloudOfflineOutline(0xf25b), // cloud-offline-outline
    CloudOutline(0xf25d), // cloud-outline
    CodeOutline(0xf26c), // code-outline
    CodeSlash(0xf26e), // code-slash
    CodeSlashOutline(0xf26f), // code-slash-outline
    CodeWorkingOutline(0xf272), // code-working-outline
    ColorPaletteOutline(0xf27e), // color-palette-outline
    ConstructOutline(0xf287), // construct-outline
    ContractOutline(0xf28a), // contract-outline
    ContrastOutline(0xf28d), // contrast-outline
    CopyOutline(0xf290), // copy-outline
    CreateOutline(0xf293), // create-outline
    CubeOutline(0xf299), // cube-outline
    LeafOutline(0xf3b3), // leaf-outline
    FastFoodOutline(0xf2f0), // fast-food-outline
    CarOutline(0xf1e2), // car-outline
    FootballOutline(0xf32c), // football-outline
    FlagOutline(0xf311), // flag-outline
    BackspaceOutline(0xf155), // backspace-outline
    SyncOutline(0xf5ba), // sync-outline
    SunnyOutline(0xf5ae), // sunny-outline
    DesktopOutline(0xf29f), // desktop-outline
    DiceOutline(0xf2a5), // dice-outline
    DocumentOutline(0xf2b1), // document-outline
    DocumentTextOutline(0xf2b4), // document-text-outline
    DownloadOutline(0xf2ba), // download-outline
    EllipseOutline(0xf2cc), // ellipse-outline
    EllipsisHorizontal(0xf2ce), // ellipsis-horizontal
    EllipsisVertical(0xf2d4), // ellipsis-vertical
    ExitOutline(0xf2de), // exit-outline
    ExpandOutline(0xf2e1), // expand-outline
    ExtensionPuzzleOutline(0xf2e4), // extension-puzzle-outline
    EyeOffOutline(0xf2e8), // eye-off-outline
    EyeOutline(0xf2ea), // eye-outline
    FilmOutline(0xf2ff), // film-outline
    Filter(0xf301), // filter
    FingerPrintOutline(0xf308), // finger-print-outline
    Flash(0xf316), // flash
    FlashOutline(0xf31a), // flash-outline
    FlaskOutline(0xf320), // flask-outline
    Folder(0xf325), // folder
    FolderOpenOutline(0xf327), // folder-open-outline
    FolderOutline(0xf329), // folder-outline
    GiftOutline(0xf338), // gift-outline
    GitBranchOutline(0xf33b), // git-branch-outline
    GitCommitOutline(0xf33e), // git-commit-outline
    GitCompareOutline(0xf341), // git-compare-outline
    GitNetworkOutline(0xf347), // git-network-outline
    GitPullRequestOutline(0xf34a), // git-pull-request-outline
    GlobeOutline(0xf350), // globe-outline
    HardwareChipOutline(0xf365), // hardware-chip-outline
    Heart(0xf36a), // heart
    HelpCircleOutline(0xf37e), // help-circle-outline
    HomeOutline(0xf383), // home-outline
    HourglassOutline(0xf386), // hourglass-outline
    ImageOutline(0xf38f), // image-outline
    Images(0xf391), // images
    InformationCircle(0xf398), // information-circle
    InformationCircleOutline(0xf399), // information-circle-outline
    KeyOutline(0xf3a4), // key-outline
    LanguageOutline(0xf3aa), // language-outline
    LaptopOutline(0xf3ad), // laptop-outline
    LayersOutline(0xf3b0), // layers-outline
    LinkOutline(0xf3b9), // link-outline
    ListOutline(0xf3bf), // list-outline
    LocateOutline(0xf3c2), // locate-outline
    LockClosed(0xf3c7), // lock-closed
    LockClosedOutline(0xf3c8), // lock-closed-outline
    LogIn(0xf3cd), // log-in
    LogOut(0xf3d0), // log-out
    LogOutOutline(0xf3d1), // log-out-outline
    LogoDiscord(0xf3e6), // logo-discord
    LogoGithub(0xf3f3), // logo-github
    LogoTwitter(0xf41c), // logo-twitter
    LogoX(0xf64b), // logo-x
    MailOutline(0xf434), // mail-outline
    Mic(0xf454), // mic
    MicOutline(0xf45e), // mic-outline
    MicOff(0xf458), // mic-off
    Call(0xf1d8), // call
    CallOutline(0xf1d9), // call-outline
    Ellipse(0xf2cb), // ellipse
    Pause(0xf493), // pause
    Play(0xf4c6), // play
    VolumeHigh(0xf613), // volume-high
    HeartOutline(0xf377), // heart-outline
    SearchOutline(0xf563), // search-outline
    MoonOutline(0xf461), // moon-outline
    NewspaperOutline(0xf473), // newspaper-outline
    NotificationsOutline(0xf47f), // notifications-outline
    OptionsOutline(0xf48b), // options-outline
    PaperPlaneOutline(0xf48e), // paper-plane-outline
    PauseOutline(0xf497), // pause-outline
    Pencil(0xf49c), // pencil
    PeopleOutline(0xf4a3), // people-outline
    PersonAddOutline(0xf4a7), // person-add-outline
    PersonCircleOutline(0xf4aa), // person-circle-outline
    PersonOutline(0xf4ac), // person-outline
    PhonePortraitOutline(0xf4b5), // phone-portrait-outline
    PlayCircleOutline(0xf4ce), // play-circle-outline
    PowerOutline(0xf4e8), // power-outline
    PulseOutline(0xf4f7), // pulse-outline
    QrCodeOutline(0xf4fd), // qr-code-outline
    Refresh(0xf514), // refresh
    RefreshOutline(0xf518), // refresh-outline
    ReloadOutline(0xf51e), // reload-outline
    Remove(0xf520), // remove
    RemoveCircleOutline(0xf522), // remove-circle-outline
    ReturnDownForwardOutline(0xf53c), // return-down-forward-outline
    ReturnUpBackOutline(0xf53f), // return-up-back-outline
    Search(0xf55f), // search
    ServerOutline(0xf569), // server-outline
    SettingsOutline(0xf56c), // settings-outline
    ShieldCheckmarkOutline(0xf579), // shield-checkmark-outline
    ShieldOutline(0xf57e), // shield-outline
    SparklesOutline(0xf58d), // sparkles-outline
    SpeedometerOutline(0xf590), // speedometer-outline
    SquareOutline(0xf593), // square-outline
    Stop(0xf59e), // stop
    StopCircle(0xf59f), // stop-circle
    TabletPortraitOutline(0xf5c0), // tablet-portrait-outline
    TerminalOutline(0xf5c9), // terminal-outline
    TextOutline(0xf5cc), // text-outline
    TimeOutline(0xf5de), // time-outline
    TimerOutline(0xf5e1), // timer-outline
    TrashOutline(0xf5f6), // trash-outline
    Videocam(0xf60d), // videocam
    Warning(0xf628), // warning
    WarningOutline(0xf629), // warning-outline
}

internal val IoniconsFamily = FontFamily(Font(R.font.ionicons))

/**
 * One glyph in a [size] x [size] box, like `<Ionicons size={size} />`. Unlike
 * RN text, the glyph does not grow with the system font scale: every icon
 * here sits in a fixed-size slot.
 */
@Composable
fun Icon(
    icon: Ionicon,
    size: Dp,
    color: Color,
    modifier: Modifier = Modifier,
    contentDescription: String? = null,
) {
    if (icon == Ionicon.Share) {
        androidx.compose.material3.Icon(MaterialSymbols.Share, contentDescription, modifier.size(size), tint = color)
        return
    }
    GlyphIcon(icon.codepoint, IoniconsFamily, size, color, modifier, contentDescription)
}

/** A glyph from an icon font, drawn the way [Icon] draws Ionicons. */
@Composable
fun GlyphIcon(
    codepoint: Int,
    family: FontFamily,
    size: Dp,
    color: Color,
    modifier: Modifier = Modifier,
    contentDescription: String? = null,
) {
    val fontSize = with(LocalDensity.current) { size.toSp() }
    Box(
        modifier = modifier
            .size(size)
            .then(if (contentDescription != null) Modifier.semantics { this.contentDescription = contentDescription } else Modifier),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = String(Character.toChars(codepoint)),
            style = TextStyle(
                fontFamily = family,
                fontSize = fontSize,
                lineHeight = fontSize,
                lineHeightStyle = RnLineHeightStyle,
                color = color,
            ),
            maxLines = 1,
            softWrap = false,
        )
    }
}
