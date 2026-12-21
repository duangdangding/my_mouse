use rodio::{Decoder, OutputStream, OutputStreamHandle, Sink, Source};
use std::{
    collections::HashMap,
    io::Cursor,
    sync::{mpsc, Arc, OnceLock},
    thread,
    time::Duration,
};

const MAX_ACTIVE_SOUNDS: usize = 24;
const MAX_CACHED_SOUNDS: usize = 32;

#[derive(Debug)]
struct PlayRequest {
    root_directory: String,
    file: String,
    start_ms: u32,
    end_ms: u32,
    maximum_ms: u32,
    volume: f32,
}

enum PlayerCommand {
    Play(PlayRequest, mpsc::Sender<Result<(), String>>),
    Stop,
}

struct DecodedSound {
    channels: u16,
    sample_rate: u32,
    samples: Arc<[f32]>,
}

impl DecodedSound {
    fn duration_ms(&self) -> u64 {
        let frames = self.samples.len() as u64 / u64::from(self.channels);
        frames.saturating_mul(1000) / u64::from(self.sample_rate)
    }
}

struct ClipSource {
    sound: Arc<DecodedSound>,
    position: usize,
    end: usize,
    volume: f32,
    duration: Duration,
}

impl Iterator for ClipSource {
    type Item = f32;

    fn next(&mut self) -> Option<Self::Item> {
        if self.position >= self.end {
            return None;
        }
        let sample = self.sound.samples[self.position] * self.volume;
        self.position += 1;
        Some(sample)
    }
}

impl Source for ClipSource {
    fn current_frame_len(&self) -> Option<usize> {
        None
    }

    fn channels(&self) -> u16 {
        self.sound.channels
    }

    fn sample_rate(&self) -> u32 {
        self.sound.sample_rate
    }

    fn total_duration(&self) -> Option<Duration> {
        Some(self.duration)
    }
}

struct Player {
    // 输出流必须在播放器线程的整个生命周期内保持存活。
    _stream: OutputStream,
    handle: OutputStreamHandle,
    active: Vec<Sink>,
    cache: HashMap<String, Arc<DecodedSound>>,
}

impl Player {
    fn new() -> Result<Self, String> {
        let (stream, handle) = OutputStream::try_default()
            .map_err(|error| format!("无法打开系统音频输出：{error}"))?;
        Ok(Self {
            _stream: stream,
            handle,
            active: Vec::new(),
            cache: HashMap::new(),
        })
    }

    fn decode(&mut self, request: &PlayRequest) -> Result<Arc<DecodedSound>, String> {
        let key = format!("{}\0{}", request.root_directory, request.file);
        if let Some(sound) = self.cache.get(&key) {
            return Ok(sound.clone());
        }
        let (_, bytes) = crate::sound::read_file(&request.root_directory, &request.file)?;
        let decoder = Decoder::new(Cursor::new(bytes))
            .map_err(|error| format!("无法解码音效文件：{error}"))?;
        let channels = decoder.channels();
        let sample_rate = decoder.sample_rate();
        let samples = decoder.convert_samples::<f32>().collect::<Vec<_>>();
        if samples.is_empty() || channels == 0 || sample_rate == 0 {
            return Err("音效文件没有可播放的音频数据".to_string());
        }
        let sound = Arc::new(DecodedSound {
            channels,
            sample_rate,
            samples: samples.into(),
        });
        if self.cache.len() >= MAX_CACHED_SOUNDS {
            // 限制长时间使用后的缓存占用，避免大量音频同时常驻内存。
            if let Some(oldest) = self.cache.keys().next().cloned() {
                self.cache.remove(&oldest);
            }
        }
        self.cache.insert(key, sound.clone());
        Ok(sound)
    }

    fn play(&mut self, request: PlayRequest) -> Result<(), String> {
        let sound = self.decode(&request)?;
        let duration_ms = sound.duration_ms();
        let Some((start_ms, end_ms)) = clip_bounds(
            duration_ms,
            request.start_ms,
            request.end_ms,
            request.maximum_ms,
        ) else {
            return Err("裁剪区间为空，请调整音效起止时间".to_string());
        };
        let channels = usize::from(sound.channels);
        let sample_rate = u64::from(sound.sample_rate);
        let start = (start_ms.saturating_mul(sample_rate) / 1000) as usize * channels;
        let end = ((end_ms.saturating_mul(sample_rate) / 1000) as usize * channels)
            .min(sound.samples.len());
        if end <= start {
            return Err("裁剪区间为空，请调整音效起止时间".to_string());
        }
        self.active.retain(|sink| !sink.empty());
        if self.active.len() >= MAX_ACTIVE_SOUNDS {
            self.active.remove(0).stop();
        }
        let sink = Sink::try_new(&self.handle)
            .map_err(|error| format!("无法创建音效音源：{error}"))?;
        sink.append(ClipSource {
            sound: sound.clone(),
            position: start,
            end,
            volume: request.volume,
            duration: Duration::from_millis(end_ms - start_ms),
        });
        sink.play();
        self.active.push(sink);
        Ok(())
    }

    fn stop(&mut self) {
        for sink in self.active.drain(..) {
            sink.stop();
        }
    }
}

static PLAYER: OnceLock<Result<mpsc::Sender<PlayerCommand>, String>> = OnceLock::new();

fn player() -> Result<&'static mpsc::Sender<PlayerCommand>, String> {
    match PLAYER.get_or_init(|| {
        let (sender, receiver) = mpsc::channel::<PlayerCommand>();
        let (ready, initialized) = mpsc::channel::<Result<(), String>>();
        thread::Builder::new()
            .name("mouse-glow-audio".to_string())
            .spawn(move || {
                // 部分平台的音频流不能跨线程移动，必须在播放线程内创建。
                let mut player = match Player::new() {
                    Ok(player) => player,
                    Err(error) => {
                        let _ = ready.send(Err(error));
                        return;
                    }
                };
                let _ = ready.send(Ok(()));
                while let Ok(command) = receiver.recv() {
                    match command {
                        PlayerCommand::Play(request, response) => {
                            let _ = response.send(player.play(request));
                        }
                        PlayerCommand::Stop => player.stop(),
                    }
                }
            })
            .map_err(|error| format!("无法启动音频播放线程：{error}"))?;
        initialized
            .recv()
            .map_err(|_| "音频输出初始化没有返回结果".to_string())??;
        Ok(sender)
    }) {
        Ok(sender) => Ok(sender),
        Err(error) => Err(error.clone()),
    }
}

fn clip_bounds(duration_ms: u64, start_ms: u32, end_ms: u32, maximum_ms: u32) -> Option<(u64, u64)> {
    let start = u64::from(start_ms).min(duration_ms);
    let maximum = u64::from(maximum_ms.min(5000));
    let requested_end = if end_ms > start_ms {
        u64::from(end_ms)
    } else {
        start.saturating_add(maximum)
    };
    let end = duration_ms
        .min(start.saturating_add(maximum))
        .min(requested_end.max(start));
    (end > start).then_some((start, end))
}

#[allow(clippy::too_many_arguments)]
pub fn play(
    root_directory: String,
    file: String,
    start_ms: u32,
    end_ms: u32,
    maximum_ms: u32,
    volume: f32,
) -> Result<(), String> {
    let request = PlayRequest {
        root_directory,
        file,
        start_ms: start_ms.min(3_600_000),
        end_ms: end_ms.min(3_605_000),
        maximum_ms,
        volume: if volume.is_finite() {
            volume.clamp(0.0, 1.0)
        } else {
            0.8
        },
    };
    let (response, result) = mpsc::channel();
    player()?
        .send(PlayerCommand::Play(request, response))
        .map_err(|_| "音频播放线程已停止".to_string())?;
    result
        .recv()
        .map_err(|_| "音频播放任务没有返回结果".to_string())?
}

pub fn stop() {
    // 尚未播放过时不初始化音频设备。
    if let Some(Ok(player)) = PLAYER.get() {
        let _ = player.send(PlayerCommand::Stop);
    }
}

#[cfg(test)]
mod tests {
    use super::clip_bounds;

    #[test]
    fn clip_bounds_limit_duration_and_default_end() {
        assert_eq!(clip_bounds(10_000, 1200, 9000, 5000), Some((1200, 6200)));
        assert_eq!(clip_bounds(10_000, 1200, 1200, 3000), Some((1200, 4200)));
        assert_eq!(clip_bounds(2000, 1200, 9000, 5000), Some((1200, 2000)));
        assert_eq!(clip_bounds(2000, 2000, 3000, 5000), None);
        assert_eq!(clip_bounds(2000, 100, 2000, 0), None);
    }
}
