// Only the receiver-facing parts of logged-in/out states are needed here.
// No account flows or timer callbacks are instantiated.
namespace brave_account {
struct LoggedOutState : StateBase {
  LoggedOutState(AccountStatePrefs&, scoped_refptr<network::SharedURLLoaderFactory>,
                 const os_crypt_async::Encryptor&, AddObserverCallback observer)
      : StateBase(std::move(observer)) {}
};
struct LoggedInState : StateBase {
  LoggedInState(AccountStatePrefs&, scoped_refptr<network::SharedURLLoaderFactory>,
                const os_crypt_async::Encryptor&, AddObserverCallback observer)
      : StateBase(std::move(observer)) {}
  base::OneShotTimer& update_email_timer_for_testing() { std::abort(); }
};
}  // namespace brave_account
