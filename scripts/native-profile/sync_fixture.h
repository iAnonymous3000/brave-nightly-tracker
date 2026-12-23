// Only the collaborator surfaces touched by the pinned controller dispatch
// and bridge decision. All external effects terminate at GoogleMock methods.
#pragma once
#include "fixture.h"
#include <gmock/gmock.h>
#include <cstdlib>
#include <iostream>

#define CHECK(x) REQUIRE(x)
#define DCHECK(x) REQUIRE(x)
#define CHECK_EQ(a, b) REQUIRE((a) == (b))
#define DCHECK_CALLED_ON_VALID_SEQUENCE(x) ((void)0)
#define DVLOG(n) if (false) std::cerr
using GaiaId = std::string;

namespace base {
template <class F, class T> auto BindRepeating(F fn, WeakPtr<T> weak) {
  return BindOnce(fn, weak);
}
template <class T> struct AutoReset {
  T* p;
  T previous;
  AutoReset(T* value, T next) : p(value), previous(std::exchange(*p, next)) {}
  ~AutoReset() { *p = previous; }
};
}
namespace syncer {
enum DataType { PASSWORDS };
enum class SyncMode { kFull, kTransportOnly };
enum class SyncStopMetadataFate { CLEAR_METADATA };
enum class ConfigureReason { kReconfiguration };
struct ConfigureContext {
  GaiaId authenticated_gaia_id;
  std::string cache_guid;
  SyncMode sync_mode;
  ConfigureReason reason;
  base::Time configuration_start_time;
};
struct DataTypeActivationRequest : ConfigureContext { std::function<void()> error_handler; };
struct DataTypeControllerDelegate {
  MOCK_METHOD(void, OnSyncStarting, (const DataTypeActivationRequest&, base::OnceClosure));
};
using MockDataTypeControllerDelegate = DataTypeControllerDelegate;
struct DataTypeLocalDataBatchUploader {};
using MockDataTypeLocalDataBatchUploader = DataTypeLocalDataBatchUploader;
struct DataTypeController {
  using ModelLoadCallback = std::function<void()>;
  using StopCallback = base::OnceClosure;
  using Delegate = std::unique_ptr<DataTypeControllerDelegate>;
  DataTypeController(DataType, std::unique_ptr<DataTypeLocalDataBatchUploader>);
  DataTypeController(DataType, Delegate, Delegate, std::unique_ptr<DataTypeLocalDataBatchUploader>);
  virtual ~DataTypeController();
  void InitDataTypeController(Delegate, Delegate);
  virtual void LoadModels(const ConfigureContext&, const ModelLoadCallback&);
  virtual void Stop(SyncStopMetadataFate, StopCallback) { std::abort(); }
  void ClearMetadataIfStopped() {}  // Only startup routing is under test.
  void OnDelegateStarted() { std::abort(); }
  void ReportModelError() { std::abort(); }
  bool CalledOnValidSequence() const { return true; }
  DataType type() const { return type_; }
  DataType type_;
  std::unique_ptr<DataTypeLocalDataBatchUploader> batch_uploader_;
  std::map<SyncMode, Delegate> delegate_map_;
  DataTypeControllerDelegate* delegate_ = nullptr;
  enum { NOT_RUNNING, MODEL_STARTING } state_ = NOT_RUNNING;
  ModelLoadCallback model_load_callback_;
  base::WeakPtrFactory<DataTypeController> weak_ptr_factory_{this};
};
inline auto DataTypeToDebugString(DataType type) { return std::to_string(type); }
struct MetadataChangeList { void DropAllChanges() {} };
}  // namespace syncer

namespace password_manager {
using testing::Return;
using PrimaryKeyToPasswordSpecificsDataMap = std::map<int, std::unique_ptr<StoredCredential>>;
inline StoredCredential StoredCredentialFromSpecifics(const StoredCredential& value) { return value; }
struct PasswordStoreChange {
  enum Kind { REMOVE };
  Kind kind;
  StoredCredential row;
};
using PasswordStoreChangeList = std::vector<PasswordStoreChange>;
enum class FormRetrievalResult { kSuccess };

struct SyncMetadataMock {
  MOCK_METHOD(void, DeleteAllSyncMetadata, (syncer::DataType));
};
struct CallbackMock { MOCK_METHOD(void, Run, ()); };
struct StoreMock {
  MOCK_METHOD(bool, IsAccountStore, (), (const));
  MOCK_METHOD(bool, DeleteAndRecreateDatabaseFile, ());
  MOCK_METHOD(void, NotifyCredentialsChanged, (const PasswordStoreChangeList&));
  SyncMetadataMock metadata;
  SyncMetadataMock* GetMetadataStore() { return &metadata; }
  std::map<int, StoredCredential> rows;
  void AddLoginWithPrimaryKey(StoredCredential value) {
    REQUIRE(rows.emplace(value.primary_key, value).second);
  }
  FormRetrievalResult ReadAllCredentials(PrimaryKeyToPasswordSpecificsDataMap* result) {
    for (const auto& [key, value] : rows)
      result->emplace(key, std::make_unique<StoredCredential>(value));
    return FormRetrievalResult::kSuccess;
  }
};
struct PasswordSyncBridge {
  StoreMock* password_store_sync_;
  syncer::WipeModelUponSyncDisabledBehavior wipe_model_upon_sync_disabled_behavior_;
  CallbackMock& sync_enabled_or_disabled_cb_;
  bool is_processing_remote_sync_changes_ = false;
  auto CreateMetadataChangeList() { return std::make_unique<syncer::MetadataChangeList>(); }
  void ApplyDisableSyncChanges(std::unique_ptr<syncer::MetadataChangeList>);
};
inline StoredCredential MakeStoredCredential(std::string realm) {
  StoredCredential row;
  row.primary_key = 1;
  row.signon_realm = std::move(realm);
  return row;
}
class PasswordSyncBridgeTest : public testing::Test {
 protected:
  using Behavior = syncer::WipeModelUponSyncDisabledBehavior;
  explicit PasswordSyncBridgeTest(Behavior policy = Behavior::kNever)
      : bridge_{&store, policy, callback} {
    ON_CALL(store, IsAccountStore()).WillByDefault(Return(policy == Behavior::kAlways));
  }
  auto* fake_db() { return &store; }
  auto* mock_password_store_sync() { return &store; }
  auto* mock_sync_metadata_store_sync() { return &store.metadata; }
  auto* mock_sync_enabled_or_disabled_cb() { return &callback; }
  auto* bridge() { return &bridge_; }
 private:
  testing::NiceMock<StoreMock> store;
  testing::NiceMock<CallbackMock> callback;
  PasswordSyncBridge bridge_;
};
}  // namespace password_manager
