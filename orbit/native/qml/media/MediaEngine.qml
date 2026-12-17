import QtQuick
import QtMultimedia

// The music player behind the Media singleton (kept in its own file so Orbit still starts
// when Qt Multimedia is missing: Media then reports available = false).
MediaPlayer {
    id: p
    audioOutput: AudioOutput { volume: 1.0 }
    readonly property bool isPlaying: playbackState === MediaPlayer.PlayingState
    readonly property bool ended: mediaStatus === MediaPlayer.EndOfMedia
    readonly property bool failed: error !== MediaPlayer.NoError
    // tags from the file, read by the player once the media is loaded
    readonly property string metaTitle: metaData.stringValue(MediaMetaData.Title)
    readonly property string metaArtist: metaData.stringValue(MediaMetaData.ContributingArtist) || metaData.stringValue(MediaMetaData.AlbumArtist)
    readonly property string metaAlbum: metaData.stringValue(MediaMetaData.AlbumTitle)
}
