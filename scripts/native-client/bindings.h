// The selected tests only use one provider at a time. Providers are the real
// upstream FakeHelper and FakeAgent. Dispatch is in-process, and disconnects
// are posted on the virtual queue. No OS pipe or OS identity is available.
#pragma once
#include "devices.h"
#include <set>

#define GUARDED_BY_CONTEXT(sequence)
template <class T> using scoped_refptr = T*;
namespace base {
template <class T> auto WrapUnique(T* ptr) { return std::unique_ptr<T>(ptr); }
template <class T> using flat_set = std::set<T>;
}

namespace mojo {
using ReceiverId = uint64_t;
template <class T> struct PendingRemote {
  ScopedMessagePipeHandle channel;
  explicit PendingRemote(ScopedMessagePipeHandle pipe, int = 0) : channel(std::move(pipe)) {}
};
template <class T> struct PendingReceiver {
  ScopedMessagePipeHandle channel;
  explicit PendingReceiver(ScopedMessagePipeHandle pipe) : channel(std::move(pipe)) {}
};

// A notification queued for one connection is canceled by resetting its peer.
inline void PostDisconnect(ScopedMessagePipeHandle state, bool remote_closed) {
  base::queue.Post([state, remote_closed] {
    auto& callback = remote_closed ? state->on_remote_close : state->on_receiver_close;
    if (callback && !(remote_closed && state->paused)) callback.Run();
  });
}
template <class T> class Remote {
  ScopedMessagePipeHandle state;
 public:
  Remote() = default;
  Remote(Remote&&) = default;
  Remote(const Remote&) = delete;
  explicit Remote(PendingRemote<T> pending) { Bind(std::move(pending)); }
  ~Remote() { reset(); }
  void Bind(PendingRemote<T> pending) {
    CHECK(!state);
    state = std::move(pending.channel);
  }
  PendingReceiver<T> BindNewPipeAndPassReceiver() {
    CHECK(!state);
    state = std::make_shared<Channel>();
    return PendingReceiver<T>(state);
  }
  T* get() const { return state ? static_cast<T*>(state->service) : nullptr; }
  T* operator->() const { CHECK(get()); return get(); }
  void set_disconnect_handler(base::OnceClosure callback) {
    state->on_receiver_close = std::move(callback);
  }
  void reset() {
    if (!state) return;
    state->on_receiver_close.Reset();
    state->remote_closed = true;
    if (!state->paused && state->on_remote_close) PostDisconnect(state, true);
    state.reset();
  }
};

template <class T> class Receiver {
  T* target;
  ScopedMessagePipeHandle state;
 public:
  explicit Receiver(T* obj) : target(obj) {}
  ~Receiver() { reset(); }
  bool is_bound() const { return bool(state); }
  PendingRemote<T> BindNewPipeAndPassRemote() {
    CHECK(!state);
    state = std::make_shared<Channel>();
    state->service = target;
    return PendingRemote<T>(state);
  }
  void set_disconnect_handler(base::OnceClosure callback) {
    state->on_remote_close = std::move(callback);
  }
  void Pause() { state->paused = true; }
  void Resume() {
    state->paused = false;
    if (state->remote_closed) PostDisconnect(state, true);
  }
  void reset() {
    if (!state) return;
    state->service = nullptr;
    state->on_remote_close.Reset();
    state.reset();
  }
};

template <class T> class ReceiverSet {
  std::vector<ScopedMessagePipeHandle> channels;
  base::RepeatingClosure on_disconnect;
  ReceiverId sequence = 0;
 public:
  ~ReceiverSet() { Clear(); }
  void Add(T* instance, PendingReceiver<T> pending) {
    auto channel = std::move(pending.channel);
    channel->service = instance;
    channel->on_remote_close = [this] { if (on_disconnect) on_disconnect.Run(); };
    channels.push_back(std::move(channel));
    ++sequence;
  }
  size_t size() const { return channels.size(); }
  void set_disconnect_handler(base::RepeatingClosure fn) { on_disconnect = std::move(fn); }
  ReceiverId current_receiver() const { CHECK(channels.size() == 1); return sequence; }
  void FlushForTesting() { base::queue.Advance({}); }
  void Clear() {
    for (auto& channel : channels) {
      channel->service = nullptr;
      channel->on_remote_close.Reset();
      if (channel->on_receiver_close) PostDisconnect(channel, false);
    }
    channels.clear();
  }
};
}  // namespace mojo

// Only the typed method signatures of the generated interfaces are required.
// All handler bodies and the selected test assertions come from the pins.
namespace brave_vpn::mojom {
struct AgentEndpoint { virtual ~AgentEndpoint() = default; };
struct AgentHost { virtual ~AgentHost() = default; };
struct BrowserEndpoint {
  virtual ~BrowserEndpoint() = default;
  virtual void OnConnectionStateChanged(VpnConnectionState, const std::optional<std::string>&) = 0;
  virtual void OnRegionSelectionChanged(VpnRegionSelectionPtr) = 0;
  virtual void OnAutoReconnectStateChanged(bool) = 0;
  virtual void OnSmartProxyRoutingStateChanged(bool) = 0;
  virtual void OnAllowLanTrafficStateChanged(bool) = 0;
  virtual void OnLastHostnameChanged(const std::string&) = 0;
};
struct BrowserHost {
  using GetAllRegionsCallback = base::OnceCallback<void(std::vector<VpnRegionPtr>)>;
  virtual ~BrowserHost() = default;
  virtual void Connect() = 0;
  virtual void Disconnect() = 0;
  virtual void ResetConnectionState() = 0;
  virtual void GetAllRegions(GetAllRegionsCallback) = 0;
  virtual void SelectRegion(const std::string&) = 0;
  virtual void SelectRegionAutomatically() = 0;
  virtual void SetAutoReconnectState(bool) = 0;
  virtual void SetSmartProxyRoutingState(bool) = 0;
  virtual void SetAllowLanTrafficState(bool) = 0;
};
struct AgentHostProvider {
  using InitializeCallback = base::OnceCallback<void(InitializeResult)>;
  using BindAgentHostCallback = base::OnceCallback<void(BindHostResult)>;
  virtual ~AgentHostProvider() = default;
  virtual void Initialize(mojo::PlatformHandle, InitializeCallback) = 0;
  virtual void BindAgentHost(mojo::PendingRemote<AgentEndpoint>,
                             mojo::PendingReceiver<AgentHost>, BindAgentHostCallback) = 0;
};
struct BrowserHostProvider {
  using InitializeCallback = base::OnceCallback<void(InitializeResult)>;
  using BindBrowserHostCallback = base::OnceCallback<void(BindHostResult)>;
  virtual ~BrowserHostProvider() = default;
  virtual void Initialize(uint32_t, mojo::PlatformHandle, InitializeCallback) = 0;
  virtual void BindBrowserHost(mojo::PendingRemote<BrowserEndpoint>,
                               mojo::PendingReceiver<BrowserHost>, BindBrowserHostCallback) = 0;
};
}  // namespace brave_vpn::mojom
