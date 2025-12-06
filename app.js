const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const { Sequelize, DataTypes } = require("sequelize");
const session = require("express-session");
const bcrypt = require("bcrypt");

const app = express();
const PORT = 3000;

const sequelize = new Sequelize({
  dialect: 'sqlite',
  storage: path.join(__dirname, 'database.sqlite'),
  logging: false
});

const File = sequelize.define('File', {
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true
  },
  filename: {
    type: DataTypes.STRING,
    allowNull: false
  },
  originalname: {
    type: DataTypes.STRING,
    allowNull: false
  },
  filePath: {
    type: DataTypes.STRING,
    allowNull: true
  },
  fileType: {
    type: DataTypes.ENUM('text', 'image', 'video', 'file'),
    allowNull: false,
    defaultValue: 'file'
  },
  uploadDate: {
    type: DataTypes.DATE,
    defaultValue: Sequelize.NOW
  },
  userId: {
    type: DataTypes.INTEGER,
    allowNull: true
  }
}, {
  tableName: 'files',
  timestamps: false
});

const User = sequelize.define('User', {
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true
  },
  username: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true
  },
  email: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true,
    validate: {
      isEmail: true
    }
  },
  password: {
    type: DataTypes.STRING,
    allowNull: false
  },
  profilePhoto: {
    type: DataTypes.STRING,
    allowNull: true,
    defaultValue: '/images/default-avatar.png'
  },
  createdAt: {
    type: DataTypes.DATE,
    defaultValue: Sequelize.NOW
  }
}, {
  tableName: 'users',
  timestamps: false
});

const uploadDir = "uploads";
const profilePhotosDir = "public/images/profile-photos";
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir);
}
if (!fs.existsSync(profilePhotosDir)) {
  fs.mkdirSync(profilePhotosDir, { recursive: true });
}

const defaultAvatarPath = path.join(__dirname, 'public', 'images', 'default-avatar.png');
if (!fs.existsSync(path.dirname(defaultAvatarPath))) {
  fs.mkdirSync(path.dirname(defaultAvatarPath), { recursive: true });
}
if (!fs.existsSync(defaultAvatarPath)) {
  const defaultAvatarContent = `
    <svg width="200" height="200" xmlns="http://www.w3.org/2000/svg">
      <circle cx="100" cy="100" r="80" fill="#4CAF50"/>
      <text x="100" y="120" text-anchor="middle" fill="white" font-size="80" font-family="Arial">👤</text>
    </svg>
  `;
  fs.writeFileSync(defaultAvatarPath, defaultAvatarContent);
}

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    cb(null, file.originalname);
  }
});

const profilePhotoStorage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, profilePhotosDir);
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, 'profile-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({ storage: storage });
const uploadProfilePhoto = multer({ 
  storage: profilePhotoStorage,
  fileFilter: function (req, file, cb) {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Можно загружать только изображения'), false);
    }
  },
  limits: {
    fileSize: 5 * 1024 * 1024 
  }
});

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use(session({
  secret: 'your-secret-key-change-this',
  resave: false,
  saveUninitialized: false,
  cookie: { 
    maxAge: 24 * 60 * 60 * 1000 
  }
}));

function requireAuth(req, res, next) {
  if (!req.session.userId) {
    return res.redirect('/login');
  }
  next();
}

app.use(async (req, res, next) => {
  if (req.session.userId) {
    try {
      const user = await User.findByPk(req.session.userId, {
        attributes: ['id', 'username', 'email', 'profilePhoto']
      });
      req.user = user; 
      res.locals.user = user; 
    } catch (error) {
      console.error('Ошибка при получении пользователя:', error);
    }
  }
  next();
});

function processTemplate(html, req, additionalData = {}) {
  if (req.user && req.user.username) {
    html = html.replace(/{{user\.username}}/g, req.user.username);
  } else {
    html = html.replace(/{{user\.username}}/g, 'Пользователь');
  }
  
  Object.keys(additionalData).forEach(key => {
    const regex = new RegExp(`{{${key}}}`, 'g');
    html = html.replace(regex, additionalData[key] || '');
  });
  
  return html;
}

app.get("/", requireAuth, (req, res) => {
  try {
    let html = fs.readFileSync(path.join(__dirname, "views", "index.html"), "utf8");
    html = processTemplate(html, req);
    res.send(html);
  } catch (error) {
    console.error("Ошибка при загрузке главной страницы:", error);
    res.status(500).send("Ошибка сервера");
  }
});

app.get("/register", (req, res) => {
  if (req.session.userId) {
    return res.redirect('/');
  }
  res.sendFile(path.join(__dirname, "views", "register.html"));
});

app.post("/register", async (req, res) => {
  try {
    const { username, email, password } = req.body;
    
    const existingUser = await User.findOne({ 
      where: { 
        [Sequelize.Op.or]: [{ username }, { email }]
      }
    });
    
    if (existingUser) {
      return res.send(`
        <div class="error-message">
          <h2>Ошибка регистрации</h2>
          <p>Пользователь с таким именем или email уже существует</p>
          <a href="/register">Вернуться к регистрации</a>
        </div>
      `);
    }
    
    const hashedPassword = await bcrypt.hash(password, 10);
    
    const user = await User.create({
      username,
      email,
      password: hashedPassword
    });
    
    req.session.userId = user.id;
    res.redirect('/profile');
    
  } catch (error) {
    console.error("Ошибка при регистрации:", error);
    res.status(500).send(`
      <div class="error-message">
        <h2>Ошибка сервера</h2>
        <p>Произошла ошибка при регистрации</p>
        <a href="/register">Вернуться к регистрации</a>
      </div>
    `);
  }
});

app.get("/login", (req, res) => {
  if (req.session.userId) {
    return res.redirect('/');
  }
  res.sendFile(path.join(__dirname, "views", "login.html"));
});

app.post("/login", async (req, res) => {
  try {
    const { username, password } = req.body;
    
    const user = await User.findOne({ where: { username } });
    
    if (!user) {
      return res.send(`
        <div class="error-message">
          <h2>Ошибка входа</h2>
          <p>Неверное имя пользователя или пароль</p>
          <a href="/login">Вернуться ко входу</a>
        </div>
      `);
    }
    
    const passwordMatch = await bcrypt.compare(password, user.password);
    
    if (!passwordMatch) {
      return res.send(`
        <div class="error-message">
          <h2>Ошибка входа</h2>
          <p>Неверное имя пользователя или пароль</p>
          <a href="/login">Вернуться ко входу</a>
        </div>
      `);
    }
    
    req.session.userId = user.id;
    res.redirect('/profile');
    
  } catch (error) {
    console.error("Ошибка при входе:", error);
    res.status(500).send(`
      <div class="error-message">
        <h2>Ошибка сервера</h2>
        <p>Произошла ошибка при входе</p>
        <a href="/login">Вернуться ко входу</a>
      </div>
    `);
  }
});

app.get("/logout", (req, res) => {
  req.session.destroy();
  res.redirect('/login');
});

app.get("/profile", requireAuth, async (req, res) => {
  try {
    const user = await User.findByPk(req.session.userId, {
      attributes: ['id', 'username', 'email', 'profilePhoto', 'createdAt']
    });
    
    if (!user) {
      return res.redirect('/logout');
    }
    
    const userFiles = await File.findAll({
      where: { userId: user.id },
      order: [['uploadDate', 'DESC']],
      limit: 5
    });
    
    let html = fs.readFileSync(path.join(__dirname, "views", "profile.html"), "utf8");
    
    html = html
      .replace(/{{username}}/g, user.username)
      .replace(/{{email}}/g, user.email)
      .replace(/{{profilePhoto}}/g, user.profilePhoto)
      .replace(/{{createdAt}}/g, new Date(user.createdAt).toLocaleDateString())
      .replace(/{{userId}}/g, user.id);
    
    let recentFiles = "";
    if (userFiles.length > 0) {
      userFiles.forEach(file => {
        recentFiles += `
          <tr>
            <td>${file.originalname}</td>
            <td>${file.fileType}</td>
            <td>${new Date(file.uploadDate).toLocaleString()}</td>
            <td><a href="/download/${file.id}">Скачать</a></td>
          </tr>
        `;
      });
    } else {
      recentFiles = "<tr><td colspan='4'>Нет загруженных файлов</td></tr>";
    }
    
    html = html.replace(/{{RECENT_FILES}}/g, recentFiles);
    
    res.send(html);
    
  } catch (error) {
    console.error("Ошибка при загрузке профиля:", error);
    res.status(500).send("Ошибка при загрузке профиля");
  }
});

app.get("/profile/edit", requireAuth, async (req, res) => {
  try {
    const user = await User.findByPk(req.session.userId, {
      attributes: ['id', 'username', 'email', 'profilePhoto']
    });
    
    if (!user) {
      return res.redirect('/logout');
    }
    
    let html = fs.readFileSync(path.join(__dirname, "views", "edit-profile.html"), "utf8");
    
    html = html
      .replace(/{{username}}/g, user.username)
      .replace(/{{email}}/g, user.email)
      .replace(/{{profilePhoto}}/g, user.profilePhoto);
    
    res.send(html);
    
  } catch (error) {
    console.error("Ошибка при загрузке формы редактирования:", error);
    res.status(500).send("Ошибка при загрузке формы редактирования");
  }
});

app.post("/profile/update", requireAuth, uploadProfilePhoto.single('profilePhoto'), async (req, res) => {
  try {
    const { username, email } = req.body;
    const userId = req.session.userId;
    
    const user = await User.findByPk(userId);
    if (!user) {
      return res.redirect('/logout');
    }
    
    if (username !== user.username) {
      const existingUser = await User.findOne({ where: { username } });
      if (existingUser) {
        return res.send(`
          <div class="error-message">
            <h2>Ошибка обновления</h2>
            <p>Имя пользователя уже занято</p>
            <a href="/profile/edit">Вернуться к редактированию</a>
          </div>
        `);
      }
    }
    
    if (email !== user.email) {
      const existingEmail = await User.findOne({ where: { email } });
      if (existingEmail) {
        return res.send(`
          <div class="error-message">
            <h2>Ошибка обновления</h2>
            <p>Email уже используется другим пользователем</p>
            <a href="/profile/edit">Вернуться к редактированию</a>
          </div>
        `);
      }
    }
    
    user.username = username;
    user.email = email;
    
    if (req.file) {
      if (user.profilePhoto && !user.profilePhoto.includes('default-avatar')) {
        const oldPhotoPath = path.join(__dirname, user.profilePhoto);
        if (fs.existsSync(oldPhotoPath)) {
          fs.unlinkSync(oldPhotoPath);
        }
      }
      user.profilePhoto = '/images/profile-photos/' + req.file.filename;
    }
    
    await user.save();
    
    res.redirect('/profile');
    
  } catch (error) {
    console.error("Ошибка при обновлении профиля:", error);
    res.status(500).send(`
      <div class="error-message">
        <h2>Ошибка сервера</h2>
        <p>Произошла ошибка при обновлении профиля</p>
        <a href="/profile/edit">Вернуться к редактированию</a>
      </div>
    `);
  }
});

app.post("/upload", requireAuth, upload.single("filedata"), async (req, res) => {
  try {
    if (!req.file) {
      return res.sendFile(path.join(__dirname, "views", "error.html"));
    }

    const filename = req.file.filename;
    const originalname = req.file.originalname;
    const filePath = req.file.path;
    
    let fileType = 'file';
    if (req.file.mimetype.startsWith('image/')) {
      fileType = 'image';
    } else if (req.file.mimetype.startsWith('video/')) {
      fileType = 'video';
    } else if (req.file.mimetype.startsWith('text/')) {
      fileType = 'text';
    }

    const fileRecord = await File.create({
      filename: filename,
      originalname: originalname,
      filePath: filePath,
      fileType: fileType,
      uploadDate: new Date(),
      userId: req.session.userId
    });

    let html = fs.readFileSync(path.join(__dirname, "views", "success.html"), "utf8");
    html = processTemplate(html, req, {
      originalname: originalname,
      fileType: fileType,
      id: fileRecord.id
    });
    
    res.send(html);
  } catch (error) {
    console.error("Ошибка при загрузке файла:", error);
    res.status(500).send("Ошибка сервера");
  }
});

app.get("/files", requireAuth, async (req, res) => {
  try {
    const files = await File.findAll({
      where: { userId: req.session.userId },
      order: [['uploadDate', 'DESC']]
    });

    let html = fs.readFileSync(path.join(__dirname, "views", "files.html"), "utf8");
    
    html = processTemplate(html, req);
    
    html = html.replace(/{{filesCount}}/g, files.length);
    
    let tableRows = "";
    if (files.length === 0) {
      tableRows = "<tr><td colspan='7'>Нет загруженных файлов</td></tr>";
    } else {
      files.forEach(file => {
        const typeClass = `type-${file.fileType}`;
        tableRows += `
          <tr>
            <td>${file.id}</td>
            <td>${file.originalname}</td>
            <td class="${typeClass}">${file.fileType}</td>
            <td>${file.filename}</td>
            <td>${new Date(file.uploadDate).toLocaleString()}</td>
            <td>${file.filePath}</td>
            <td><a href="/download/${file.id}" class="download-btn">Скачать</a></td>
          </tr>
        `;
      });
    }
    
    html = html.replace(/{{TABLE_ROWS}}/g, tableRows);
    
    res.send(html);
  } catch (error) {
    console.error("Ошибка при получении файлов:", error);
    res.status(500).send("Ошибка сервера");
  }
});

app.get("/download/:id", requireAuth, async (req, res) => {
  try {
    const fileId = req.params.id;
    const fileRecord = await File.findByPk(fileId);
    
    if (!fileRecord) {
      return res.status(404).send("Файл не найден");
    }
    
    if (fileRecord.userId !== req.session.userId) {
      return res.status(403).send("Доступ запрещен");
    }
    
    const filePath = fileRecord.filePath || path.join(uploadDir, fileRecord.filename);
    
    if (!fs.existsSync(filePath)) {
      return res.status(404).send("Файл не найден на диске");
    }
    
    res.download(filePath, fileRecord.originalname, (err) => {
      if (err) {
        console.error("Ошибка при скачивании файла:", err);
        res.status(500).send("Ошибка при скачивании файла");
      }
    });
    
  } catch (error) {
    console.error("Ошибка при скачивании файла:", error);
    res.status(500).send("Ошибка сервера");
  }
});

sequelize.sync({ force: false })
  .then(() => {
    console.log("База данных подключена и синхронизирована");
    
    app.listen(PORT, () => {
      console.log(`Сервер запущен на http://localhost:${PORT}`);
    });
  })
  .catch(err => {
    console.error("Ошибка подключения к базе данных:", err);
  });