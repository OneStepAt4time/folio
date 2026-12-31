import { findPassages } from './find-passages'

onmessage = ({ data }: MessageEvent<{ text: string; term: string; limit: number }>) => {
  postMessage(findPassages(data.text, data.term, data.limit))
}
