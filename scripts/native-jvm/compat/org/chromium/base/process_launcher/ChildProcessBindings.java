package org.chromium.base.process_launcher;

import android.content.Intent;
import android.os.IBinder;
import android.os.RemoteException;
import org.chromium.base.BaseFeatures;
import org.chromium.base.library_loader.IRelroLibInfo;
import org.chromium.chrome.browser.flags.ChromeFeatureList;

// Compile-only declarations. The release fixture supplies its own fake connections and
// exercises the actual LegacyChildServiceConnectionController. No Binder IPC is supported.
class ChildProcessConstants {
    static final String EXTRA_BROWSER_PACKAGE_NAME = "org.chromium.base.extra.browser_package_name";
}

interface IChildProcessArgs {}

interface IParentProcess {
    void finishSetupConnection(int pid, int uid, int zygotePid, long millis, IRelroLibInfo info);
    void reportExceptionInInit(String exception);
    void reportCleanExit();
    abstract class Stub implements IParentProcess {}
}

interface IChildProcessService {
    class Stub {
        static IChildProcessService asInterface(IBinder binder) { throw new UnsupportedOperationException(); }
    }
    IBinder asBinder();
    String getSourceDir() throws RemoteException;
    void forceKill() throws RemoteException;
    void dumpProcessStack() throws RemoteException;
    void consumeRelroLibInfo(IRelroLibInfo info) throws RemoteException;
    void setupConnection(IChildProcessArgs args, IParentProcess parent, java.util.List<IBinder> clients)
            throws RemoteException;
    void onSelfFreeze() throws RemoteException;
}

class RebindServiceConnection {
    RebindServiceConnection(int max) { throw new UnsupportedOperationException(); }
    void rebind(Intent intent, int flags, String name) { throw new UnsupportedOperationException(); }
    void unbind() { throw new UnsupportedOperationException(); }
}

class ChildServiceConnectionImpl implements ChildServiceConnection {
    ChildServiceConnectionImpl(Object... arguments) { throw new UnsupportedOperationException("No system binding"); }
    public boolean bindServiceConnection() { throw new UnsupportedOperationException(); }
    public void unbindServiceConnection(Runnable callback) { throw new UnsupportedOperationException(); }
    public boolean isBound() { throw new UnsupportedOperationException(); }
    public boolean updateGroupImportance(int group, int importance) { throw new UnsupportedOperationException(); }
    public void retire() { throw new UnsupportedOperationException(); }
    public void rebindService(int flags, boolean urgent) { throw new UnsupportedOperationException(); }
}

class RebindingChildServiceConnectionController implements ChildServiceConnectionController {
    static boolean isEnabled() {
        return ChromeFeatureList.isEnabled(BaseFeatures.REBINDING_CHILD_SERVICE_CONNECTION_CONTROLLER);
    }

    RebindingChildServiceConnectionController(Object... arguments) {
        throw new UnsupportedOperationException("Only the explicitly selected legacy controller is supported");
    }
    public boolean bind(int state) { throw new UnsupportedOperationException(); }
    public void unbind() { throw new UnsupportedOperationException(); }
    public void rebind() { throw new UnsupportedOperationException(); }
    public boolean updateGroupImportance(int group, int importance) { throw new UnsupportedOperationException(); }
    public void replaceService(Intent intent) { throw new UnsupportedOperationException(); }
    public void setEffectiveBindingState(int state) { throw new UnsupportedOperationException(); }
    public int getBindingState() { throw new UnsupportedOperationException(); }
    public int getBindingStateCurrentOrWhenDied() { throw new UnsupportedOperationException(); }
    public boolean isUnbound() { throw new UnsupportedOperationException(); }
    public ChildProcessConnectionState getConnectionStateForDebugging() { throw new UnsupportedOperationException(); }
}
