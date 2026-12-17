package com.ex.data;

import com.ex.model.*;
import static com.ex.data.Defaults.TIMEOUT;
import java.util.List;
import javax.inject.Inject;

public class UserRepository implements Repository<User> {
    @Inject
    public UserRepository() {}

    public List<User> all() {
        return List.of();
    }
}
