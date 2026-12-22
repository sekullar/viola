import type { WrappedData } from "../../player/statsTypes";
import type { SlideTheme } from "./palette";
import {
  IntroSlide,
  MinutesSlide,
  PeakHourSlide,
  TopArtistsSlide,
  TopTrackSlide,
  TopTracksSlide,
} from "./slidesPart1";
import {
  DiscoveriesSlide,
  OutroSlide,
  PersonaSlide,
  StreakSlide,
  WeekdaysSlide,
} from "./slidesPart2";

export const SLIDE_COUNT = 11;

type Props = {
  index: number;
  data: WrappedData;
  theme: SlideTheme;
  paused: boolean;
  sharing: boolean;
  shareMessage: string | null;
  onShare: () => void;
  onClose: () => void;
};

/** 11 Wrapped hikâye slaydının dağıtıcısı. */
export function WrappedSlide({
  index,
  data,
  theme,
  paused,
  sharing,
  shareMessage,
  onShare,
  onClose,
}: Props) {
  switch (index) {
    case 0:
      return <IntroSlide data={data} theme={theme} paused={paused} />;
    case 1:
      return <MinutesSlide data={data} theme={theme} paused={paused} />;
    case 2:
      return <TopTrackSlide data={data} theme={theme} paused={paused} />;
    case 3:
      return <TopTracksSlide data={data} theme={theme} paused={paused} />;
    case 4:
      return <TopArtistsSlide data={data} theme={theme} paused={paused} />;
    case 5:
      return <PeakHourSlide data={data} theme={theme} paused={paused} />;
    case 6:
      return <WeekdaysSlide data={data} theme={theme} paused={paused} />;
    case 7:
      return <StreakSlide data={data} theme={theme} paused={paused} />;
    case 8:
      return <DiscoveriesSlide data={data} theme={theme} paused={paused} />;
    case 9:
      return <PersonaSlide data={data} theme={theme} paused={paused} />;
    default:
      return (
        <OutroSlide
          data={data}
          theme={theme}
          paused={paused}
          sharing={sharing}
          shareMessage={shareMessage}
          onShare={onShare}
          onClose={onClose}
        />
      );
  }
}
