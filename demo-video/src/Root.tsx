import {Composition} from 'remotion';
import {Demo} from './Demo';
import {FPS, TOTAL} from './data';
export const RemotionRoot = () => (
  <Composition id="Demo" component={Demo} durationInFrames={TOTAL} fps={FPS} width={1920} height={1080} />
);
