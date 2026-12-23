// In-memory fixtures. There are no platform handles, live network observers,
// privileged processes, or calls to OS networking or power APIs.
#pragma once
#include "task_environment.h"

namespace mojo {
struct PlatformHandle {};
struct NamedPlatformChannel {
  struct Options {};
  using ServerName = std::string;
  static ServerName ServerNameFromUTF8(std::string s) { return s; }
};
struct Channel {
  void* service = nullptr;
  base::OnceClosure on_remote_close, on_receiver_close;
  bool paused = false, remote_closed = false;
};
struct ScopedMessagePipeHandle : std::shared_ptr<Channel> {
  ScopedMessagePipeHandle() = default;
  ScopedMessagePipeHandle(std::shared_ptr<Channel> p) : std::shared_ptr<Channel>(std::move(p)) {}
  bool is_valid() const { return bool(*this); }
};
struct MessagePipe {
  ScopedMessagePipeHandle handle0 = std::make_shared<Channel>();
  ScopedMessagePipeHandle handle1 = handle0;
};
template <class T> T Clone(const T& obj) { return obj; }
}  // namespace mojo

namespace base {
inline std::string StrCat(std::initializer_list<std::string_view> parts) {
  std::string text;
  for (auto& part : parts) text += part;
  return text;
}
struct CheckedObserver { virtual ~CheckedObserver() = default; };
template <class T> class ObserverList {
  std::vector<T*> observers;
 public:
  bool empty() const { return observers.empty(); }
  void AddObserver(T* p) {
    CHECK(std::find(observers.begin(), observers.end(), p) == observers.end());
    observers.push_back(p);
  }
  void RemoveObserver(T* p) { CHECK(std::erase(observers, p) == 1); }
  template <class F, class... Args> void Notify(F method, const Args&... args) {
    for (T* p : observers) std::invoke(method, p, args...);
  }
};
template <class Source, class Observer> class ScopedObservation {
  Source* source = nullptr;
  Observer* observer;
 public:
  explicit ScopedObservation(Observer* p) : observer(p) {}
  void Observe(Source* object) {
    CHECK(!source);
    source = object;
    source->AddObserver(observer);
  }
  ~ScopedObservation() { if (source) source->RemoveObserver(observer); }
};
struct PowerSuspendObserver {
  virtual ~PowerSuspendObserver() = default;
  virtual void OnSuspend() = 0;
  virtual void OnResume() = 0;
};
class PowerMonitor {
  ObserverList<PowerSuspendObserver> observers;
 public:
  static PowerMonitor* GetInstance() { static PowerMonitor self; return &self; }
  void AddPowerSuspendObserver(PowerSuspendObserver* p) { observers.AddObserver(p); }
  void RemovePowerSuspendObserver(PowerSuspendObserver* p) { observers.RemoveObserver(p); }
  void Post(void (PowerSuspendObserver::*method)()) {
    queue.Post([this, method]() { observers.Notify(method); });
  }
};
namespace test {
struct ScopedPowerMonitorTestSource {
  void Suspend() { PowerMonitor::GetInstance()->Post(&PowerSuspendObserver::OnSuspend); }
  void Resume() { PowerMonitor::GetInstance()->Post(&PowerSuspendObserver::OnResume); }
};
}
}  // namespace base

namespace net {
struct NetworkChangeNotifier {
  enum ConnectionType { CONNECTION_NONE, CONNECTION_WIFI };
  struct NetworkChangeObserver {
    virtual ~NetworkChangeObserver() = default;
    virtual void OnNetworkChanged(ConnectionType) = 0;
  };
  static inline ConnectionType current = CONNECTION_WIFI;
  static inline base::ObserverList<NetworkChangeObserver> observers;
  static bool IsOffline() { return current == CONNECTION_NONE; }
  void SetConnectionType(ConnectionType t) { current = t; }
  static void AddNetworkChangeObserver(NetworkChangeObserver* p) { observers.AddObserver(p); }
  static void RemoveNetworkChangeObserver(NetworkChangeObserver* p) { observers.RemoveObserver(p); }
  static void NotifyObserversOfNetworkChangeForTests(ConnectionType t) {
    base::queue.Post([t] { observers.Notify(&NetworkChangeObserver::OnNetworkChanged, t); });
  }
};
namespace test {
struct ScopedMockNetworkChangeNotifier {
  NetworkChangeNotifier notifier;
  ScopedMockNetworkChangeNotifier() { notifier.SetConnectionType(NetworkChangeNotifier::CONNECTION_WIFI); }
  ~ScopedMockNetworkChangeNotifier() { notifier.SetConnectionType(NetworkChangeNotifier::CONNECTION_WIFI); }
  NetworkChangeNotifier* mock_network_change_notifier() { return &notifier; }
};
}
}  // namespace net

namespace brave_vpn::mojom {
template <class T> struct Ptr {
  std::optional<T> obj;
  Ptr(std::nullptr_t) {}
  Ptr(T value) : obj(std::move(value)) {}
  Ptr Clone() const { return *this; }
  bool is_null() const { return !obj; }
  explicit operator bool() const { return bool(obj); }
  bool operator==(const Ptr&) const = default;
  const T* operator->() const { return &obj.value(); }
  T* operator->() { return &obj.value(); }
  const T& operator*() const { return obj.value(); }
};
struct VpnRegion {
  std::string name;
  RegionPrecision region_precision{};
  bool operator==(const VpnRegion&) const = default;
  static Ptr<VpnRegion> New() { return VpnRegion{}; }
};
using VpnRegionPtr = Ptr<VpnRegion>;
struct VpnRegionSelection {
  bool is_automatic;
  VpnRegionPtr region;
  bool Equals(const VpnRegionSelection& rhs) const {
    return is_automatic == rhs.is_automatic && region == rhs.region;
  }
  static Ptr<VpnRegionSelection> New(bool automatic, VpnRegionPtr value) {
    return VpnRegionSelection{automatic, std::move(value)};
  }
};
using VpnRegionSelectionPtr = Ptr<VpnRegionSelection>;
}  // namespace brave_vpn::mojom
